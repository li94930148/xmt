import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium, type Browser, type BrowserContext, type Page, type Request as PlaywrightRequest } from 'playwright';

const API_PORT = 3001;
const VITE_PORT = 5174;
const API_HOST = '127.0.0.1';
const VITE_HOST = '127.0.0.1';
const DEFAULT_TIMEOUT_MS = 30_000;

type ApiResult = { status: number; body: unknown };
type UserMutationDatabase = Awaited<ReturnType<typeof seedTemporaryDatabase>>['db'];

function assertNeverSecretPath(databasePath: string) {
  const normalized = path.resolve(databasePath);
  const repositoryData = path.resolve(process.cwd(), 'data') + path.sep;
  assert(!normalized.startsWith(repositoryData), 'CI browser smoke database must never use the repository data directory');
  assert(normalized.startsWith(os.tmpdir() + path.sep), 'CI browser smoke database must live in a disposable OS temporary directory');
}

async function assertPortFree(port: number) {
  await new Promise<void>((resolve, reject) => {
    const server = net.createServer();
    server.once('error', (error) => reject(new Error(`Required local smoke-test port ${port} is unavailable: ${error.message}`)));
    server.listen(port, '127.0.0.1', () => server.close((error) => error ? reject(error) : resolve()));
  });
}

async function waitForHttp(url: string, timeoutMs = 60_000) {
  const startedAt = Date.now();
  let lastError = 'no response';
  while (Date.now() - startedAt < timeoutMs) {
    try {
      const parsed = new URL(url);
      const client = parsed.protocol === 'https:' ? await import('node:https') : await import('node:http');
      const statusCode = await new Promise<number>((resolve, reject) => {
        const request = client.get(parsed, { rejectUnauthorized: false }, (response) => {
          response.resume();
          response.once('end', () => resolve(response.statusCode ?? 0));
        });
        request.setTimeout(2_000, () => request.destroy(new Error('readiness request timed out')));
        request.once('error', reject);
      });
      if (statusCode >= 200 && statusCode < 300) return;
      lastError = `HTTP ${statusCode}`;
    } catch (error) {
      lastError = error instanceof Error ? error.message : 'unknown readiness error';
    }
    await delay(300);
  }
  throw new Error(`Timed out waiting for ${url}: ${lastError}`);
}

function startProcess(args: string[], env: NodeJS.ProcessEnv): ChildProcess {
  const child = spawn(process.execPath, args, {
    cwd: process.cwd(),
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const output: string[] = [];
  const capture = (chunk: Buffer) => {
    output.push(chunk.toString('utf8'));
    if (output.length > 30) output.shift();
  };
  child.stdout?.on('data', capture);
  child.stderr?.on('data', capture);
  (child as ChildProcess & { smokeOutput?: string[] }).smokeOutput = output;
  return child;
}

async function stopProcess(child: ChildProcess | null) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()));
  child.kill('SIGTERM');
  await Promise.race([exited, delay(5_000)]);
  if (child.exitCode === null && child.signalCode === null) {
    child.kill('SIGKILL');
    await Promise.race([exited, delay(2_000)]);
  }
}

function childOutput(child: ChildProcess | null) {
  return (child as (ChildProcess & { smokeOutput?: string[] }) | null)?.smokeOutput?.join('') || '';
}

async function waitUntil(check: () => Promise<boolean>, description: string, timeoutMs = DEFAULT_TIMEOUT_MS) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    if (await check()) return;
    await delay(150);
  }
  throw new Error(`Timed out waiting for ${description}`);
}

async function waitVisible(page: Page, selector: string, description: string) {
  const locator = page.locator(selector).first();
  await waitUntil(() => locator.isVisible().catch(() => false), description);
  return locator;
}

async function login(page: Page, baseUrl: string, username: string, password: string) {
  await page.goto(`${baseUrl}/login`, { waitUntil: 'domcontentloaded' });
  await page.locator('#login-username:visible').fill(username);
  await page.locator('#login-password:visible').fill(password);
  await page.locator('form:visible button[type="submit"]').click();
  await page.waitForURL((url) => url.pathname !== '/login', { timeout: 20_000 });
  await page.getByRole('navigation', { name: '侧边导航' }).waitFor({ state: 'visible', timeout: 20_000 });
}

async function apiFetch(page: Page, url: string, method = 'GET', data?: unknown): Promise<ApiResult> {
  return page.evaluate(async ({ requestUrl, requestMethod, requestData }) => {
    const runtime = (window as typeof window & { __xmtAuthRuntime?: { getAccessToken?: () => string | null } }).__xmtAuthRuntime;
    const token = runtime?.getAccessToken?.()
      || sessionStorage.getItem('xmt_token')
      || localStorage.getItem('xmt_token');
    if (!token) throw new Error('Authenticated browser session token is unavailable');
    const response = await fetch(requestUrl, {
      method: requestMethod,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(requestData === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(requestData === undefined ? {} : { body: JSON.stringify(requestData) }),
    });
    const text = await response.text();
    let body: unknown = null;
    try { body = text ? JSON.parse(text) : null; } catch { body = text; }
    return { status: response.status, body };
  }, { requestUrl: url, requestMethod: method, requestData: data });
}

async function refreshBrowserPermissions(page: Page) {
  const permissionResponsePromise = page.waitForResponse((response) => (
    new URL(response.url()).pathname === '/api/permissions/my' && response.request().method() === 'GET'
  ), { timeout: 15_000 });
  await page.evaluate(() => {
    try { Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' }); } catch { /* focus event remains useful */ }
    window.dispatchEvent(new Event('focus'));
    window.dispatchEvent(new Event('online'));
  });
  const response = await permissionResponsePromise;
  assert.equal(response.status(), 200, 'Foreground permission refresh must read the real permissions API');
  const payload = await response.json() as { success?: boolean; data?: unknown } | unknown[];
  const codes = Array.isArray(payload)
    ? payload
    : payload && typeof payload === 'object' && 'data' in payload && Array.isArray(payload.data)
      ? payload.data
      : null;
  assert(codes && codes.every((code) => typeof code === 'string'), 'Permission refresh returned an invalid permission list');
  return codes as string[];
}

function responseData<T>(result: ApiResult, operation: string): T {
  assert(result.status >= 200 && result.status < 300, `${operation} failed with HTTP ${result.status}: ${JSON.stringify(result.body)}`);
  const envelope = result.body as { success?: boolean; data?: T } | T;
  if (envelope && typeof envelope === 'object' && 'success' in envelope) {
    assert(envelope.success === true, `${operation} returned an unsuccessful API response: ${JSON.stringify(result.body)}`);
    return envelope.data as T;
  }
  return envelope as T;
}

async function assertUserUpdateRequestShape(
  db: UserMutationDatabase,
  targetUserId: number,
  expectedFields: Record<string, unknown>,
  identityChanged: boolean,
  description: string,
) {
  const fields = ['password', 'email', 'role', 'name', 'enabled'];
  const canonicalPayload = fields.map((field) => [
    field,
    Object.prototype.hasOwnProperty.call(expectedFields, field),
    expectedFields[field] ?? null,
  ]);
  const secret = process.env.JWT_SECRET;
  assert(secret, 'Temporary API must expose its test-only request fingerprint secret to the smoke harness');
  const expectedFingerprint = crypto.createHmac('sha256', secret)
    .update(JSON.stringify([targetUserId, canonicalPayload]))
    .digest('hex');
  const storedRequest = await db.execute({
    sql: `SELECT request_fingerprint FROM user_update_request_keys
          WHERE target_user_id = ? AND identity_changed = ? ORDER BY rowid DESC LIMIT 1`,
    args: [targetUserId, identityChanged ? 1 : 0],
  });
  assert.equal(storedRequest.rows[0]?.request_fingerprint, expectedFingerprint, description);
}

async function seedTemporaryDatabase(databasePath: string) {
  process.env.NODE_ENV = 'test';
  process.env.XMT_DB_PATH = databasePath;
  process.env.DATABASE_PATH = '';
  process.env.DATABASE_URL = '';
  process.env.HOST = API_HOST;
  process.env.PORT = String(API_PORT);
  process.env.JWT_SECRET = crypto.randomBytes(48).toString('base64url');
  process.env.XMT_TOKEN_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');
  process.env.XMT_BOOTSTRAP_SEED_USERS = 'false';
  process.env.NODE_OPTIONS = [process.env.NODE_OPTIONS, '--dns-result-order=ipv4first'].filter(Boolean).join(' ');

  const [{ initDatabase }, { db }, bcryptModule] = await Promise.all([
    import('../api/database/db.js'),
    import('../api/database/connection.js'),
    import('bcrypt'),
  ]);
  await initDatabase();

  const roleResult = await db.execute('SELECT id FROM roles WHERE code = ?', ['member']);
  const roleId = Number(roleResult.rows[0]?.id);
  assert(Number.isSafeInteger(roleId) && roleId > 0, 'Default member role was not initialized');
  const permissionResult = await db.execute('SELECT id, code FROM permissions');
  const permissionIds = new Map(permissionResult.rows.map((row) => [String(row.code), Number(row.id)]));
  const requiredPermissions = ['topic:create', 'topic:view', 'topic:update', 'workflow:shooting', 'production:view', 'production:update'];
  for (const code of requiredPermissions) assert(permissionIds.has(code), `Missing test permission: ${code}`);
  const attachedRolePermissionId = permissionIds.get('analytics:create');
  assert(attachedRolePermissionId, 'Missing test permission: analytics:create');
  const userViewId = permissionIds.get('user:view');
  assert(userViewId, 'Missing user:view permission definition');

  // Keep all work inside a disposable database while using the real app auth and routes.
  const seedLabel = crypto.randomBytes(4).toString('hex');
  const adminUsername = `ci_admin_${seedLabel}`;
  const memberUsername = `ci_member_${seedLabel}`;
  const roleOnlyUsername = `ci_role_edit_${seedLabel}`;
  const disabledUsername = `ci_disabled_${seedLabel}`;
  const scopedUsername = `ci_scoped_${seedLabel}`;
  const password = crypto.randomBytes(24).toString('hex');
  const hash = await bcryptModule.default.hash(password, 10);

  for (const username of [adminUsername, memberUsername, roleOnlyUsername, disabledUsername]) {
    await db.execute({ sql: 'DELETE FROM user_roles WHERE user_id IN (SELECT id FROM users WHERE username = ?)', args: [username] });
    await db.execute({ sql: 'DELETE FROM users WHERE username = ?', args: [username] });
  }

  const adminInsert = await db.execute({
    sql: `INSERT INTO users (username,password,email,role,name,enabled,force_change_password) VALUES (?,?,?,?,?,1,0)`,
    args: [adminUsername, hash, `${adminUsername}@ci.invalid`, 'admin', 'CI 浏览器管理员'],
  });
  const memberInsert = await db.execute({
    sql: `INSERT INTO users (username,password,email,role,name,enabled,force_change_password) VALUES (?,?,?,?,?,1,0)`,
    args: [memberUsername, hash, `${memberUsername}@ci.invalid`, 'member', 'CI 浏览器成员'],
  });
  const roleOnlyInsert = await db.execute({
    sql: `INSERT INTO users (username,password,email,role,name,enabled,force_change_password) VALUES (?,?,?,?,?,1,0)`,
    args: [roleOnlyUsername, hash, `${roleOnlyUsername}@ci.invalid`, 'member', 'CI 启用角色编辑成员'],
  });
  const disabledInsert = await db.execute({
    sql: `INSERT INTO users (username,password,email,role,name,enabled,force_change_password) VALUES (?,?,?,?,?,0,0)`,
    args: [disabledUsername, hash, `${disabledUsername}@ci.invalid`, 'member', 'CI 停用浏览器成员'],
  });
  const adminId = Number(adminInsert.lastInsertRowid);
  const memberId = Number(memberInsert.lastInsertRowid);
  const roleOnlyUserId = Number(roleOnlyInsert.lastInsertRowid);
  const disabledUserId = Number(disabledInsert.lastInsertRowid);
  const scopedRoleCode = `ci_scoped_primary_${seedLabel}`;
  const scopedRole = await db.execute({
    sql: 'INSERT INTO roles (code,name,description,is_system) VALUES (?,?,?,0)',
    args: [scopedRoleCode, `CI 范围受限主角色 ${seedLabel}`, '只用于核验内容操作权限与主角色记录范围'],
  });
  const scopedActorInsert = await db.execute({
    sql: 'INSERT INTO users (username,password,email,role,name,enabled,force_change_password) VALUES (?,?,?,?,?,1,0)',
    args: [scopedUsername, hash, `${scopedUsername}@ci.invalid`, scopedRoleCode, 'CI 范围验收成员'],
  });
  const scopedActorId = Number(scopedActorInsert.lastInsertRowid);
  await db.execute({ sql: 'INSERT INTO user_roles (user_id,role_id) VALUES (?,?)', args: [adminId, Number((await db.execute('SELECT id FROM roles WHERE code = ?', ['admin'])).rows[0]?.id)] });
  await db.execute({ sql: 'INSERT INTO user_roles (user_id,role_id) VALUES (?,?)', args: [memberId, roleId] });
  await db.execute({ sql: 'INSERT INTO user_roles (user_id,role_id) VALUES (?,?)', args: [roleOnlyUserId, roleId] });
  await db.execute({ sql: 'INSERT INTO user_roles (user_id,role_id) VALUES (?,?)', args: [disabledUserId, roleId] });
  await db.execute({ sql: 'INSERT INTO user_roles (user_id,role_id) VALUES (?,?)', args: [scopedActorId, Number(scopedRole.lastInsertRowid)] });
  await db.execute({ sql: 'INSERT INTO user_roles (user_id,role_id) VALUES (?,?)', args: [scopedActorId, Number((await db.execute('SELECT id FROM roles WHERE code = ?', ['camera'])).rows[0]?.id)] });
  const secondaryRoleCode = `ci_secondary_${seedLabel}`;
  const secondaryRole = await db.execute({
    sql: 'INSERT INTO roles (code,name,description,is_system) VALUES (?,?,?,0)',
    args: [secondaryRoleCode, `CI 临时附加角色 ${seedLabel}`, '只用于核验普通资料编辑保留附加角色'],
  });
  await db.execute({ sql: 'INSERT INTO user_roles (user_id,role_id) VALUES (?,?)', args: [memberId, Number(secondaryRole.lastInsertRowid)] });
  await db.execute({
    sql: 'INSERT INTO role_permissions (role_id,permission_id) VALUES (?,?)',
    args: [Number(secondaryRole.lastInsertRowid), attachedRolePermissionId],
  });

  const memberPermissionIds = requiredPermissions.map((code) => permissionIds.get(code)!);
  for (const permissionId of memberPermissionIds) {
    await db.execute({ sql: 'INSERT OR IGNORE INTO role_permissions (role_id,permission_id) VALUES (?,?)', args: [roleId, permissionId] });
  }
  await db.execute({ sql: 'DELETE FROM role_permissions WHERE role_id = ? AND permission_id = ?', args: [roleId, userViewId] });

  const now = new Date().toISOString();
  let topic11Title = '';
  let topic101Title = '';
  for (let id = 1; id <= 101; id += 1) {
    const title = `CI-B6-成片制作关联选题-${String(id).padStart(3, '0')}`;
    if (id === 11) topic11Title = title;
    if (id === 101) topic101Title = title;
    await db.execute({
      sql: `INSERT INTO topics (id,title,description,outline,outline_markdown,outline_json,platform,creator_id,status,submitted_at,stage_entered_at,created_at,updated_at)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      args: [id, title, `临时浏览器验收数据 ${id}`, 'CI outline', 'CI outline', '{}', 'douyin', memberId, 'shooting', now, now, now, now],
    });
  }
  const auditTopicId = 102;
  const auditTopicTitle = 'CI-B6-审核负责人真实提交流程';
  await db.execute({
    sql: `INSERT INTO topics (id,title,description,outline,outline_markdown,outline_json,platform,creator_id,status,submitted_at,stage_entered_at,created_at,updated_at)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    args: [auditTopicId, auditTopicTitle, '临时待审核验收数据', 'CI audit outline', 'CI audit outline', '{}', 'douyin', memberId, 'pending', now, now, now, now],
  });
  const dramaTopicId = 103;
  const dramaTopicTitle = `CI-S1-短剧剧集选题-${seedLabel}`;
  await db.execute({
    sql: `INSERT INTO topics (id,title,description,outline,outline_markdown,outline_json,platform,creator_id,status,submitted_at,stage_entered_at,created_at,updated_at)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    args: [dramaTopicId, dramaTopicTitle, '临时短剧浏览器验收数据', 'CI drama outline', 'CI drama outline', '{}', 'douyin', memberId, 'shooting', now, now, now, now],
  });
  const dramaProductionResult = await db.execute({
    sql: `INSERT INTO production (topic_id,version,content,content_markdown,content_json,status,operator_id)
          VALUES (?, 'v1.0', ?, ?, ?, 'approved', ?)`,
    args: [dramaTopicId, 'CI-S1 已审核剧集稿正文', '# CI-S1 已审核剧集稿正文', '{"type":"doc","content":[]}', memberId],
  });
  const scopeRelatedTopicId = 104;
  const scopeUnrelatedTopicId = 105;
  const scopeRelatedTopicTitle = 'CI-A4 本人范围内的选题';
  const scopeUnrelatedTopicTitle = 'CI-A4 其他负责人选题';
  for (const topic of [
    { id: scopeRelatedTopicId, title: scopeRelatedTopicTitle, creatorId: scopedActorId },
    { id: scopeUnrelatedTopicId, title: scopeUnrelatedTopicTitle, creatorId: adminId },
  ]) {
    await db.execute({
      sql: `INSERT INTO topics (id,title,description,outline,outline_markdown,outline_json,platform,creator_id,status,submitted_at,stage_entered_at,created_at,updated_at)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      args: [topic.id, topic.title, '临时内容范围浏览器验收数据', 'CI scope outline', 'CI scope outline', '{}', 'douyin', topic.creatorId, 'shooting', now, now, now, now],
    });
  }
  const productionTopicTitle = `CI-创作入口编号验收-${seedLabel}`;
  const productionTopic = await db.execute({
    sql: `INSERT INTO topics(title,description,outline,outline_markdown,outline_json,platform,creator_id,status)
          VALUES(?,?,'CI','CI','{}','douyin',?,'production')`,
    args: [productionTopicTitle, '隔离创作入口验收', adminId],
  });
  const productionRecord = await db.execute({
    sql: `INSERT INTO production(topic_id,version,content,content_markdown,content_json,status,operator_id)
          VALUES(?,'v1.0',?,?,'{}','draft',?)`,
    args: [Number(productionTopic.lastInsertRowid), 'CI 创作正文', 'CI 创作正文', adminId],
  });
  assert.notEqual(Number(productionTopic.lastInsertRowid), Number(productionRecord.lastInsertRowid),
    'The fixture must distinguish topic IDs from production IDs');
  // Put the target beyond both list page limits, using unrelated records.
  await db.execute({ sql: `UPDATE production SET created_at='2020-01-01' WHERE id=?`, args: [Number(productionRecord.lastInsertRowid)] });
  const listFillerTitle = 'CI-跨页搜索填充';
  const filler = await db.execute({
    sql: `INSERT INTO topics(title,description,outline,outline_markdown,outline_json,platform,creator_id,status)
          VALUES(?,'CI','CI','CI','{}','douyin',?,'production')`,
    args: [listFillerTitle, adminId],
  });
  await db.execute({
    sql: `INSERT INTO publishing(topic_id,platform,status,operator_id,created_at) VALUES(?,'小红书','pending',?,'2020-01-01')`,
    args: [Number(productionTopic.lastInsertRowid), adminId],
  });
  for (let index = 0; index < 51; index += 1) {
    await db.execute({
      sql: `INSERT INTO publishing(topic_id,platform,status,operator_id,created_at) VALUES(?,'视频号','pending',?,'2026-01-01')`,
      args: [Number(filler.lastInsertRowid), adminId],
    });
    if (index < 21) await db.execute({
      sql: `INSERT INTO production(topic_id,version,content,status,operator_id,created_at) VALUES(?,'v1.0','CI','draft',?,'2026-01-01')`,
      args: [Number(filler.lastInsertRowid), adminId],
    });
  }

  const mobileAuditTopics: Array<{ id: number; title: string; keepAssignee: boolean }> = [];
  for (const keepAssignee of [true, false]) {
    const title = `CI-B6-手机审核-${keepAssignee ? '保留负责人' : '指定负责人'}-${seedLabel}`;
    const result = await db.execute({
      sql: `INSERT INTO topics(title,description,outline,outline_markdown,outline_json,platform,creator_id,assignee_id,status)
            VALUES(?,'手机真实接口验收','CI','CI','{}','douyin',?,?,'pending')`,
      args: [title, adminId, keepAssignee ? memberId : null],
    });
    mobileAuditTopics.push({ id: Number(result.lastInsertRowid), title, keepAssignee });
  }

  return {
    db,
    adminUsername,
    memberUsername,
    roleOnlyUsername,
    disabledUsername,
    password,
    adminId,
    productionTopicTitle,
    productionTopicId: Number(productionTopic.lastInsertRowid),
    productionId: Number(productionRecord.lastInsertRowid),
    memberId,
    roleOnlyUserId,
    disabledUserId,
    scopedActorId,
    scopedUsername,
    scopedRoleCode,
    secondaryRoleCode,
    topic11Title,
    topic101Title,
    auditTopicId,
    auditTopicTitle,
    mobileAuditTopics,
    dramaTopicId,
    dramaTopicTitle,
    dramaProductionId: Number(dramaProductionResult.lastInsertRowid),
    scopeRelatedTopicId,
    scopeUnrelatedTopicId,
    scopeRelatedTopicTitle,
    scopeUnrelatedTopicTitle,
  };
}

async function verifyCalendarSessionIsolation(adminPage: Page, memberPage: Page, appBaseUrl: string) {
  const readSession = (page: Page) => page.evaluate(async () => {
    const moduleUrl: string = '/src/store/index.ts';
    const { useAuthStore } = await import(moduleUrl);
    const { user, token } = useAuthStore.getState();
    return { user, token };
  });
  const [adminSession, memberSession] = await Promise.all([readSession(adminPage), readSession(memberPage)]);
  assert(adminSession.user && memberSession.user && adminSession.token && memberSession.token);
  const switchSession = (session: typeof adminSession) => adminPage.evaluate(async (next) => {
    const moduleUrl: string = '/src/store/index.ts';
    const { useAuthStore } = await import(moduleUrl);
    useAuthStore.getState().login(next.user, next.token, { persist: 'session' });
  }, session);
  await adminPage.goto(`${appBaseUrl}/calendar`, { waitUntil: 'networkidle' });
  await adminPage.getByRole('button', { name: '新增', exact: true }).click();
  await adminPage.locator('#calendar-event-title').fill('CI-A 的未提交日历草稿');
  await switchSession(memberSession);
  await adminPage.locator('#calendar-event-title').waitFor({ state: 'hidden' });
  assert.equal(await adminPage.getByText('CI-A 的未提交日历草稿', { exact: true }).count(), 0);
  await switchSession(adminSession);

  let releaseResponse!: () => void;
  const heldResponse = new Promise<void>((resolve) => { releaseResponse = resolve; });
  let accepted = false;
  let posts = 0;
  let receiptReads = 0;
  const onReceiptRead = (request: PlaywrightRequest) => { if (new URL(request.url()).pathname.startsWith('/api/calendar/create-request/')) receiptReads += 1; };
  adminPage.on('request', onReceiptRead);
  const pattern = '**/api/calendar';
  await adminPage.route(pattern, async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    posts += 1;
    const response = await route.fetch();
    assert.equal(response.status(), 200, 'The calendar write is accepted by the real API before switching accounts');
    accepted = true;
    await heldResponse;
    await route.fulfill({ response });
  });
  try {
    await adminPage.getByRole('button', { name: '新增', exact: true }).click();
    await adminPage.locator('#calendar-event-title').fill('CI-A 已创建但响应迟到的事件');
    const writeResponse = adminPage.waitForResponse((response) => new URL(response.url()).pathname === '/api/calendar' && response.request().method() === 'POST');
    await adminPage.getByRole('button', { name: '创建', exact: true }).click();
    await waitUntil(async () => accepted, 'calendar create committed before its response is released');
    assert.equal(receiptReads, 0, 'An active create must not be concurrently classified as missing by an automatic receipt lookup');
    await switchSession(memberSession);
    await adminPage.locator('#calendar-event-title').waitFor({ state: 'hidden' });
    await adminPage.getByRole('button', { name: '新增', exact: true }).click();
    await adminPage.locator('#calendar-event-title').fill('CI-B 当前日历草稿');
    releaseResponse();
    await writeResponse;
    await delay(100);
    assert.equal(await adminPage.locator('#calendar-event-title').inputValue(), 'CI-B 当前日历草稿', 'A late result must not close or overwrite B\'s editor');
    assert.equal(posts, 1, 'Account switching must not repeat the calendar write');
    const memberEvents = responseData<Array<{ title: string }>>(await apiFetch(adminPage, '/api/calendar'), 'Read calendar as member B');
    assert(!memberEvents.some((event) => event.title === 'CI-A 已创建但响应迟到的事件'), 'A personal event must stay outside B\'s scope');
    await switchSession(adminSession);
    await waitUntil(async () => adminPage.evaluate(async (userId) => {
      const moduleUrl: string = '/src/utils/calendarCreateRecovery.ts';
      const { readPendingCalendarCreate } = await import(moduleUrl);
      return readPendingCalendarCreate(userId) === null;
    }, Number(adminSession.user.id)), 'A reclaims its accepted calendar receipt by a read-only request');
    await adminPage.locator('#calendar-event-title').waitFor({ state: 'hidden' });
    const adminEvents = responseData<Array<{ title: string }>>(await apiFetch(adminPage, '/api/calendar'), 'Read recovered calendar as A');
    assert.equal(adminEvents.filter((event) => event.title === 'CI-A 已创建但响应迟到的事件').length, 1);
    assert.equal(posts, 1, 'Recovering A\'s receipt must not create a second event');
    assert(receiptReads >= 1, 'Returning to A must verify the pending receipt');
    console.info('PASS: calendar account isolation preserves B drafts, ignores A late responses, and recovers A receipts without duplicate writes');
  } finally {
    releaseResponse();
    await adminPage.unroute(pattern);
    adminPage.off('request', onReceiptRead);
    await switchSession(adminSession);
  }
}

async function verifyContentRecordScopeBrowser(
  page: Page,
  appBaseUrl: string,
  seeds: Awaited<ReturnType<typeof seedTemporaryDatabase>>,
) {
  await login(page, appBaseUrl, seeds.scopedUsername, seeds.password);
  const permissions = responseData<string[]>(await apiFetch(page, '/api/permissions/my'), 'Read scoped actor permissions');
  assert(permissions.includes('topic:update'), 'The supplemental camera role grants the topic edit action');

  const ownTopic = await apiFetch(page, `/api/topics/${seeds.scopeRelatedTopicId}`);
  assert.equal(ownTopic.status, 200, 'Primary-role scope allows an assigned user to read a related record');
  await page.goto(`${appBaseUrl}/topics/${seeds.scopeRelatedTopicId}`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { name: seeds.scopeRelatedTopicTitle, exact: true }).waitFor({ state: 'visible' });
  await page.getByRole('button', { name: '编辑选题', exact: true }).waitFor({ state: 'visible' });

  const unrelatedTopic = await apiFetch(page, `/api/topics/${seeds.scopeUnrelatedTopicId}`);
  assert.equal(unrelatedTopic.status, 403, 'Supplemental action permissions do not widen the primary role record scope');
  await page.goto(`${appBaseUrl}/topics/${seeds.scopeUnrelatedTopicId}`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('alert').getByText('你没有权限查看此选题', { exact: true }).waitFor({ state: 'visible' });
  assert.equal(await page.getByRole('button', { name: '编辑选题', exact: true }).count(), 0, 'Direct navigation outside the record scope exposes no edit action');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${appBaseUrl}/topics/${seeds.scopeUnrelatedTopicId}`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('alert').getByText('你没有权限查看此选题', { exact: true }).waitFor({ state: 'visible' });
  await page.getByRole('button', { name: '重新检查访问权限', exact: true }).waitFor({ state: 'visible' });
  await page.goto(`${appBaseUrl}/topics/${seeds.scopeRelatedTopicId}`, { waitUntil: 'domcontentloaded' });
  const mobileTopicTitle = page.locator('#mobile-topic-title');
  await mobileTopicTitle.waitFor({ state: 'visible' });
  assert.equal(await mobileTopicTitle.inputValue(), seeds.scopeRelatedTopicTitle, 'Mobile topic detail must load the related topic title into its editor field');
  const width = await page.evaluate(() => ({ viewport: window.innerWidth, document: document.documentElement.scrollWidth }));
  assert(width.document <= width.viewport + 1, `Scoped topic detail overflows on mobile: ${JSON.stringify(width)}`);
  await page.setViewportSize({ width: 1_440, height: 1_000 });
}

async function verifyDramaProjectBrowser(
  adminPage: Page,
  memberPage: Page,
  appBaseUrl: string,
  seeds: Awaited<ReturnType<typeof seedTemporaryDatabase>>,
) {
  const projectTitle = `CI-S1-短剧项目-${crypto.randomBytes(3).toString('hex')}`;
  await adminPage.goto(`${appBaseUrl}/drama`, { waitUntil: 'domcontentloaded' });
  await adminPage.getByRole('heading', { name: '短剧项目', exact: true }).waitFor({ state: 'visible' });
  await adminPage.getByRole('button', { name: '新建剧目', exact: true }).first().click();
  await adminPage.getByLabel('剧目名称').fill(projectTitle);
  await adminPage.getByLabel('简介').fill('隔离数据库真实浏览器验收');
  const projectDetailResponsePromise = adminPage.waitForResponse((response) => (
    /^\/api\/drama\/projects\/\d+$/.test(new URL(response.url()).pathname) && response.request().method() === 'GET'
  ));
  const createProjectResponsePromise = adminPage.waitForResponse((response) => (
    new URL(response.url()).pathname === '/api/drama/projects' && response.request().method() === 'POST'
  ));
  await adminPage.getByRole('button', { name: '创建剧目', exact: true }).click();
  const createProjectResponse = await createProjectResponsePromise;
  assert.equal(createProjectResponse.status(), 201, 'Drama project must be created through the real API');
  const project = responseData<{ id: number }>(await createProjectResponse.json().then((body) => ({ status: createProjectResponse.status(), body })), 'Create drama project');
  const projectUrl = `${appBaseUrl}/drama/${project.id}`;
  await adminPage.waitForURL((url) => url.pathname === new URL(projectUrl).pathname, { timeout: 15_000 });
  const projectDetailResponse = await projectDetailResponsePromise;
  assert.equal(projectDetailResponse.status(), 200, `Created drama project detail must load: ${await projectDetailResponse.text()}`);
  await adminPage.getByRole('heading', { name: projectTitle, exact: true }).waitFor({ state: 'visible' });

  const memberSelect = adminPage.getByLabel('选择成员');
  await memberSelect.selectOption(String(seeds.memberId));
  const addMemberResponsePromise = adminPage.waitForResponse((response) => (
    new URL(response.url()).pathname === `/api/drama/projects/${project.id}/members` && response.request().method() === 'PUT'
  ));
  await adminPage.getByRole('button', { name: '添加分工', exact: true }).click();
  assert.equal((await addMemberResponsePromise).status(), 200, 'Writer assignment must persist through the real API');

  await adminPage.getByLabel('集名').fill('第一集');
  await adminPage.locator('#drama-topic-search').fill(seeds.dramaTopicTitle);
  const episodeTopicSelect = adminPage.getByLabel('选择关联选题');
  await waitUntil(async () => episodeTopicSelect.locator('option').allTextContents().then((options) => options.some((option) => option.includes(seeds.dramaTopicTitle))), 'drama association search result');
  await episodeTopicSelect.selectOption(String(seeds.dramaTopicId));
  await adminPage.getByLabel('负责人（可选）').selectOption(String(seeds.memberId));
  const createEpisodeResponsePromise = adminPage.waitForResponse((response) => (
    new URL(response.url()).pathname === `/api/drama/projects/${project.id}/episodes` && response.request().method() === 'POST'
  ));
  await adminPage.getByRole('button', { name: '添加剧集', exact: true }).click();
  const createEpisodeResponse = await createEpisodeResponsePromise;
  assert.equal(createEpisodeResponse.status(), 201, 'Episode must be created through the real API');
  const episode = responseData<{ id: number }>(await createEpisodeResponse.json().then((body) => ({ status: createEpisodeResponse.status(), body })), 'Create drama episode');
  await adminPage.getByRole('heading', { name: '第 1 集 · 第一集', exact: true }).waitFor({ state: 'visible' });

  await adminPage.getByRole('button', { name: '查看定稿', exact: true }).click();
  await adminPage.getByLabel('选择已通过的创作稿作为定稿来源').selectOption(String(seeds.dramaProductionId));
  const snapshotResponsePromise = adminPage.waitForResponse((response) => (
    new URL(response.url()).pathname === `/api/drama/episodes/${episode.id}/final-snapshots` && response.request().method() === 'POST'
  ));
  await adminPage.getByRole('button', { name: '保存不可变定稿', exact: true }).click();
  const snapshotResponse = await snapshotResponsePromise;
  assert.equal(snapshotResponse.status(), 200, 'Approved script final snapshot must persist through the real API');
  const snapshot = responseData<{ content: string; content_sha256: string }>(
    await snapshotResponse.json().then((body) => ({ status: snapshotResponse.status(), body })),
    'Capture approved drama script snapshot',
  );
  assert.equal(snapshot.content, 'CI-S1 已审核剧集稿正文');
  assert.match(snapshot.content_sha256, /^[a-f0-9]{64}$/);

  const scene = responseData<{ id: number; layout_revision: number }>(
    await apiFetch(adminPage, `/api/drama/episodes/${episode.id}/scenes`, 'POST', {
      scene_no: 1, title: '老宅·夜·内', location: '老宅', time_of_day: 'night',
    }),
    'Create storyboard scene',
  );
  let layoutRevision = Number(scene.layout_revision);
  const storyboardShots: Array<{ id: number }> = [];
  for (let index = 1; index <= 60; index += 1) {
    const created = responseData<{ shot: { id: number }; layout_revision: number }>(
      await apiFetch(adminPage, `/api/drama/scenes/${scene.id}/shots`, 'POST', {
        expected_layout_revision: layoutRevision,
        action: `第 ${index} 镜`, shot_size: index % 2 ? '中景' : '近景', camera_move: '固定',
        dialogue_sound: `台词 ${index}`, target_seconds: 5, owner_user_id: seeds.memberId,
      }),
      `Create storyboard shot ${index}`,
    );
    storyboardShots.push(created.shot);
    layoutRevision = created.layout_revision;
  }
  const originalTwelfthShotId = storyboardShots[11]!.id;
  responseData(
    await apiFetch(adminPage, `/api/drama/shots/${originalTwelfthShotId}/comments`, 'POST', { body: '插镜后仍保留的原第 12 镜批注' }),
    'Create stable-shot comment',
  );

  await adminPage.goto(`${appBaseUrl}/drama/${project.id}/episodes/${episode.id}/storyboard`, { waitUntil: 'domcontentloaded' });
  await adminPage.getByRole('heading', { name: '第 1 集 · 第一集 · 分镜表', exact: true }).waitFor({ state: 'visible' });
  await adminPage.getByText('60 镜 · 合计 300.0 秒', { exact: true }).waitFor({ state: 'visible' });
  await adminPage.locator('details summary').last().click();
  const insertForm = adminPage.locator('details form').last();
  await adminPage.getByLabel('插入位置').selectOption({ label: `插入到镜 12 前（#${originalTwelfthShotId}）` });
  await insertForm.locator('textarea[name="action"]').fill('补充反应镜头');
  await insertForm.locator('input[name="target_seconds"]').fill('5');
  await insertForm.locator('select[name="owner_user_id"]').selectOption(String(seeds.memberId));
  const insertShotResponsePromise = adminPage.waitForResponse((response) => (
    new URL(response.url()).pathname === `/api/drama/scenes/${scene.id}/shots` && response.request().method() === 'POST'
  ));
  await insertForm.getByRole('button', { name: '添加镜头', exact: true }).click();
  const insertShotResponse = await insertShotResponsePromise;
  assert.equal(insertShotResponse.status(), 201, 'Manager can insert a shot through the storyboard UI');
  const insertedShot = responseData<{ shot: { id: number } }>(
    await insertShotResponse.json().then((body) => ({ status: insertShotResponse.status(), body })),
    'Insert stable storyboard shot',
  ).shot;
  await adminPage.getByText('新镜头已插入，原镜头编号和批注保持关联。', { exact: true }).waitFor({ state: 'visible' });
  const movedOriginalShot = adminPage.getByRole('article', { name: '镜头 13', exact: true });
  await movedOriginalShot.getByRole('link', { name: `镜头链接 · #${originalTwelfthShotId}`, exact: true }).waitFor({ state: 'visible' });
  await movedOriginalShot.getByRole('button', { name: '批注 1', exact: true }).click();
  await movedOriginalShot.getByText('插镜后仍保留的原第 12 镜批注', { exact: true }).waitFor({ state: 'visible' });
  const newTwelfthShot = adminPage.getByRole('article', { name: '镜头 12', exact: true });
  assert.equal(await newTwelfthShot.locator('textarea').first().inputValue(), '补充反应镜头');
  await adminPage.getByText('61 镜 · 合计 305.0 秒', { exact: true }).waitFor({ state: 'visible' });

  const moveResponse = adminPage.waitForResponse((response) => (
    new URL(response.url()).pathname === `/api/drama/scenes/${scene.id}/shots/reorder` && response.request().method() === 'POST'
  ));
  await newTwelfthShot.getByRole('button', { name: '镜头 12 下移' }).click();
  assert.equal((await moveResponse).status(), 200, 'Director can move an existing shot');
  await adminPage.getByRole('article', { name: '镜头 13', exact: true })
    .getByRole('link', { name: `镜头链接 · #${insertedShot.id}`, exact: true }).waitFor({ state: 'visible' });
  const restoreOrder = adminPage.waitForResponse((response) => (
    new URL(response.url()).pathname === `/api/drama/scenes/${scene.id}/shots/reorder` && response.request().method() === 'POST'
  ));
  await adminPage.getByRole('article', { name: '镜头 13', exact: true })
    .getByRole('button', { name: '镜头 13 上移' }).click();
  assert.equal((await restoreOrder).status(), 200);
  await adminPage.getByRole('article', { name: '镜头 12', exact: true })
    .getByRole('link', { name: `镜头链接 · #${insertedShot.id}`, exact: true }).waitFor({ state: 'visible' });
  await adminPage.getByRole('article', { name: '镜头 12', exact: true }).getByLabel('画面动作').fill('筛选期间保留的草稿');
  await refreshBrowserPermissions(adminPage);
  const afterPermissionRefresh = adminPage.getByRole('article', { name: '镜头 12', exact: true }).getByLabel('画面动作');
  await afterPermissionRefresh.waitFor({ state: 'visible' });
  assert.equal(await afterPermissionRefresh.inputValue(), '筛选期间保留的草稿', 'Permission refresh must preserve unsaved shot edits');
  await adminPage.getByLabel('处理状态').selectOption('completed');
  await adminPage.getByText('0 镜 · 合计 0.0 秒', { exact: true }).waitFor({ state: 'visible' });
  await adminPage.getByLabel('处理状态').selectOption('');
  const restoredAction = adminPage.getByRole('article', { name: '镜头 12', exact: true }).getByLabel('画面动作');
  await restoredAction.waitFor({ state: 'visible' });
  assert.equal(await restoredAction.inputValue(), '筛选期间保留的草稿', 'Filtering must preserve unsaved shot edits');
  await restoredAction.fill('补充反应镜头');

  const csvDownloadPromise = adminPage.waitForEvent('download');
  await adminPage.getByRole('button', { name: '导出 CSV', exact: true }).click();
  const csvDownload = await csvDownloadPromise;
  const csvPath = path.join(os.tmpdir(), `xmt-storyboard-${crypto.randomBytes(4).toString('hex')}.csv`);
  try {
    await csvDownload.saveAs(csvPath);
    const csv = await fs.promises.readFile(csvPath);
    assert.deepEqual(Array.from(csv.subarray(0, 3)), [0xef, 0xbb, 0xbf], 'Browser CSV download is UTF-8 with BOM');
    const csvText = csv.subarray(3).toString('utf8');
    assert.ok(csvText.includes('\r\n') && !csvText.replaceAll('\r\n', '').includes('\n'), 'Browser CSV uses CRLF rows');
    assert.ok(csvText.includes('"总时长"') && csvText.includes(',"305"'), 'Browser CSV includes reconciled total duration');
    assert.ok(csvText.includes(`,"${insertedShot.id}"`), 'Browser CSV includes the inserted stable shot ID');
  } finally {
    await fs.promises.rm(csvPath, { force: true });
  }

  const secondScene = responseData<{ id: number }>(
    await apiFetch(adminPage, `/api/drama/episodes/${episode.id}/scenes`, 'POST', { scene_no: 7, title: '山路' }),
    'Create second storyboard scene',
  );
  const sceneSelect = adminPage.getByLabel('场次', { exact: true });
  await sceneSelect.selectOption(String(scene.id));
  await sceneSelect.locator(`option[value="${secondScene.id}"]`).waitFor({ state: 'attached' });
  await adminPage.getByRole('heading', { name: '场 1 · 老宅·夜·内', exact: true }).waitFor({ state: 'visible' });
  assert.ok((await sceneSelect.locator('option').allTextContents()).includes('场 7 · 山路'), 'Other scenes remain selectable');
  await sceneSelect.selectOption(String(secondScene.id));
  await adminPage.getByRole('heading', { name: '场 7 · 山路', exact: true }).waitFor({ state: 'visible' });
  assert.equal(await adminPage.getByLabel('场次号', { exact: true }).inputValue(), '8', 'New scene number uses the whole episode');
  await sceneSelect.selectOption('');
  await adminPage.getByRole('heading', { name: '场 1 · 老宅·夜·内', exact: true }).waitFor({ state: 'visible' });

  await memberPage.setViewportSize({ width: 390, height: 844 });
  await memberPage.goto(`${appBaseUrl}/drama/${project.id}/episodes/${episode.id}/storyboard`, { waitUntil: 'domcontentloaded' });
  await memberPage.getByRole('heading', { name: '第 1 集 · 第一集 · 分镜表', exact: true }).waitFor({ state: 'visible' });
  const firstMemberShot = memberPage.getByRole('article', { name: '镜头 1', exact: true });
  await firstMemberShot.getByLabel('状态').selectOption('in_progress');
  const statusUpdatePromise = memberPage.waitForResponse((response) => (
    new URL(response.url()).pathname === `/api/drama/shots/${storyboardShots[0]!.id}` && response.request().method() === 'PATCH'
  ));
  await firstMemberShot.getByRole('button', { name: '保存', exact: true }).click();
  assert.equal((await statusUpdatePromise).status(), 200, 'Assigned member can update their shot status from the mobile viewport');
  await memberPage.getByLabel('我的镜头').check();
  await memberPage.getByLabel('处理状态').selectOption('in_progress');
  await memberPage.getByText('1 镜 · 合计 5.0 秒', { exact: true }).waitFor({ state: 'visible' });
  const mobileWidth = await memberPage.evaluate(() => ({
    viewport: window.innerWidth,
    document: document.documentElement.scrollWidth,
    body: document.body.scrollWidth,
  }));
  assert(mobileWidth.document <= mobileWidth.viewport + 1 && mobileWidth.body <= mobileWidth.viewport + 1,
    `Storyboard overflows at 390px: ${JSON.stringify(mobileWidth)}`);

  await memberPage.goto(`${appBaseUrl}/drama`, { waitUntil: 'domcontentloaded' });
  const memberProjectLink = memberPage.getByRole('link', { name: new RegExp(projectTitle) });
  await memberProjectLink.waitFor({ state: 'visible' });
  await memberProjectLink.click();
  await memberPage.getByRole('heading', { name: '第 1 集 · 第一集', exact: true }).waitFor({ state: 'visible' });
  assert.equal(await memberPage.getByRole('button', { name: '添加分工', exact: true }).count(), 0, 'Writer can read the project but cannot edit project membership');
  await memberPage.getByRole('button', { name: '查看定稿', exact: true }).click();
  await memberPage.getByText('# CI-S1 已审核剧集稿正文', { exact: true }).waitFor({ state: 'visible' });
  await memberPage.getByLabel('选择已通过的创作稿作为定稿来源').selectOption(String(seeds.dramaProductionId));
  const writerFinalizationPromise = memberPage.waitForResponse((response) => (
    new URL(response.url()).pathname === `/api/drama/episodes/${episode.id}/final-snapshots` && response.request().method() === 'POST'
  ));
  await memberPage.getByRole('button', { name: '保存不可变定稿', exact: true }).click();
  assert.equal((await writerFinalizationPromise).status(), 200, 'Project writer can finalize an approved episode script at the mobile viewport');
  await memberPage.getByText('第 1 集定稿快照已保存。', { exact: true }).waitFor({ state: 'visible' });
  await verifyStoryboardCreateDrafts(adminPage, memberPage, appBaseUrl, {
    projectId: project.id, episodeId: episode.id, sceneId: scene.id,
    otherSceneId: secondScene.id, beforeShotId: originalTwelfthShotId, memberId: seeds.memberId,
  });
  await verifyStoryboardConflictAndAssignment(adminPage, memberPage, appBaseUrl, {
    projectId: project.id, episodeId: episode.id, sceneId: scene.id,
    shotId: storyboardShots[2]!.id, otherShotId: originalTwelfthShotId, memberId: seeds.memberId,
  });
  await memberPage.setViewportSize({ width: 1_440, height: 1_000 });
}

async function verifyStoryboardConflictAndAssignment(
  adminPage: Page,
  memberPage: Page,
  appBaseUrl: string,
  ids: { projectId: number; episodeId: number; sceneId: number; shotId: number; otherShotId: number; memberId: number },
) {
  type Shot = { id: number; revision: number; action: string; camera_move: string; owner_user_id: number | null; comment_count: number };
  type Board = { total_shots: number; scenes: Array<{ id: number; shots: Shot[] }> };
  const url = `${appBaseUrl}/drama/${ids.projectId}/episodes/${ids.episodeId}/storyboard`;
  const shotPath = `/api/drama/shots/${ids.shotId}`;
  const memberWrites: string[] = [];
  const observeWrite = (request: PlaywrightRequest) => {
    if (new URL(request.url()).pathname === shotPath && request.method() === 'PATCH') memberWrites.push(request.method());
  };
  const readBoard = async () => responseData<Board>(await apiFetch(adminPage, `/api/drama/episodes/${ids.episodeId}/storyboard`), 'Read storyboard for two-account acceptance');
  const save = async (page: Page, status: number) => {
    const responsePromise = page.waitForResponse((response) => new URL(response.url()).pathname === shotPath && response.request().method() === 'PATCH');
    await page.locator(`#shot-${ids.shotId}`).getByRole('button', { name: '保存', exact: true }).press('Enter');
    const response = await responsePromise;
    assert.equal(response.status(), status, 'Storyboard saves use the actual API and its revision check');
    return { status: response.status(), body: await response.json() };
  };
  memberPage.on('request', observeWrite);
  try {
    await Promise.all([
      adminPage.goto(url, { waitUntil: 'domcontentloaded' }),
      memberPage.goto(url, { waitUntil: 'domcontentloaded' }),
    ]);
    const adminRow = adminPage.locator(`#shot-${ids.shotId}`);
    const memberRow = memberPage.locator(`#shot-${ids.shotId}`);
    await adminRow.waitFor({ state: 'visible' });
    await memberRow.waitFor({ state: 'visible' });
    const baseline = (await readBoard()).scenes.flatMap((scene) => scene.shots).find((shot) => shot.id === ids.shotId);
    assert(baseline);
    assert.equal(await adminRow.getByLabel('画面动作').inputValue(), baseline.action);
    assert.equal(await memberRow.getByLabel('画面动作').inputValue(), baseline.action);
    await memberRow.getByLabel('画面动作').fill('编剧保留的本地画面');
    await adminRow.getByLabel('画面动作').fill('导演先保存的画面');
    await adminRow.getByLabel('运镜').fill('缓慢推镜');
    const firstSave = responseData<Shot>(await save(adminPage, 200), 'Director saves the first revision');
    assert.equal(firstSave.revision, baseline.revision + 1);
    await save(memberPage, 409);
    await memberRow.getByText('服务器已有新版本，草稿已保留。请选择如何继续。', { exact: true }).waitFor({ state: 'visible' });
    assert.equal(await memberRow.getByLabel('画面动作').inputValue(), '编剧保留的本地画面');
    assert.equal(await memberRow.getByRole('button', { name: '保存', exact: true }).count(), 0);
    assert.equal(memberWrites.length, 1, 'A stale write is not automatically resubmitted');
    await memberRow.getByRole('button', { name: '保留修改并基于新版本', exact: true }).press('Enter');
    assert.equal(await memberRow.getByLabel('画面动作').inputValue(), '编剧保留的本地画面');
    assert.equal(await memberRow.getByLabel('运镜').inputValue(), '缓慢推镜', 'Rebase keeps the other editor’s untouched field');
    assert.equal(memberWrites.length, 1, 'Choosing rebase only changes the local draft');
    const merged = responseData<Shot>(await save(memberPage, 200), 'Writer explicitly saves the rebased draft');
    assert.equal(merged.revision, baseline.revision + 2);
    assert.equal(merged.action, '编剧保留的本地画面');
    assert.equal(merged.camera_move, '缓慢推镜');
    await waitUntil(async () => await memberRow.getByRole('button', { name: '保存', exact: true }).count() === 0, 'confirmed rebased draft to become clean');

    await adminPage.getByRole('button', { name: '刷新', exact: true }).press('Enter');
    await waitUntil(async () => (await adminRow.getByLabel('画面动作').inputValue()) === merged.action, 'director to read the rebased result');
    await memberRow.getByLabel('画面动作').fill('准备放弃的本地画面');
    await adminRow.getByLabel('画面动作').fill('导演第二次确认的画面');
    const finalServer = responseData<Shot>(await save(adminPage, 200), 'Director saves a second revision');
    await save(memberPage, 409);
    await memberRow.getByRole('button', { name: '采用服务器版本', exact: true }).waitFor({ state: 'visible' });
    assert.equal(await memberRow.getByLabel('画面动作').inputValue(), '准备放弃的本地画面');
    await memberRow.getByRole('button', { name: '采用服务器版本', exact: true }).press('Enter');
    assert.equal(await memberRow.getByLabel('画面动作').inputValue(), finalServer.action);
    assert.equal(await memberRow.getByRole('button', { name: '保存', exact: true }).count(), 0);
    assert.equal(memberWrites.length, 3, 'Adopting the server version does not send an extra save');
    const afterConflict = (await readBoard()).scenes.flatMap((scene) => scene.shots).find((shot) => shot.id === ids.shotId);
    assert.equal(afterConflict?.revision, baseline.revision + 3);
    assert.equal(afterConflict?.action, finalServer.action);
    assert.equal(afterConflict?.camera_move, '缓慢推镜');
    console.info('PASS: two storyboard accounts detect stale saves, preserve and rebase local edits, or adopt the server without automatic writes');

    const beforeAssignment = (await readBoard()).scenes.flatMap((scene) => scene.shots);
    const selectedIds = [ids.shotId, ids.otherShotId];
    assert(selectedIds.every((id) => beforeAssignment.find((shot) => shot.id === id)?.owner_user_id === ids.memberId));
    const batchForm = adminPage.locator('main form').filter({ has: adminPage.getByRole('button', { name: '批量分派', exact: true }) }).first();
    const selectShots = async () => {
      for (const id of selectedIds) await adminPage.locator(`#shot-${id} input[type="checkbox"]`).check();
    };
    const assign = async (owner: string) => {
      await selectShots();
      await batchForm.locator('select').selectOption(owner);
      const responsePromise = adminPage.waitForResponse((response) => new URL(response.url()).pathname === `/api/drama/scenes/${ids.sceneId}/shots/batch-assign` && response.request().method() === 'POST');
      await batchForm.getByRole('button', { name: '批量分派', exact: true }).press('Enter');
      const response = await responsePromise;
      assert.equal(response.status(), 200);
      const result = responseData<{ shot_ids: number[] }>({ status: response.status(), body: await response.json() }, 'Batch assignment through browser');
      assert.deepEqual([...result.shot_ids].sort((a, b) => a - b), [...selectedIds].sort((a, b) => a - b));
    };
    await assign('');
    const afterUnassign = (await readBoard()).scenes.flatMap((scene) => scene.shots);
    for (const shot of afterUnassign) {
      const previous = beforeAssignment.find((item) => item.id === shot.id);
      assert(previous);
      assert.equal(shot.owner_user_id, selectedIds.includes(shot.id) ? null : previous.owner_user_id);
      assert.equal(shot.revision, previous.revision + (selectedIds.includes(shot.id) ? 1 : 0));
      assert.equal(shot.action, previous.action);
      assert.equal(shot.comment_count, previous.comment_count);
    }
    const ownerFilter = adminPage.getByRole('combobox', { name: '负责人', exact: true }).first();
    await ownerFilter.selectOption(String(ids.memberId));
    const remainingAssigned = afterUnassign.filter((shot) => shot.owner_user_id === ids.memberId).length;
    await waitUntil(async () => await adminPage.locator('main article').count() === remainingAssigned, 'owner filter to exclude the unassigned shots');
    for (const id of selectedIds) assert.equal(await adminPage.locator(`#shot-${id}`).count(), 0);
    await memberPage.reload({ waitUntil: 'domcontentloaded' });
    await memberRow.waitFor({ state: 'visible' });
    assert.equal(await memberRow.getByLabel('画面动作').evaluate((input) => (input as HTMLTextAreaElement).readOnly), true, 'Member loses shot edit scope after unassignment');
    const unassignedShot = afterUnassign.find((shot) => shot.id === ids.shotId);
    assert(unassignedShot);
    const deniedWrite = await apiFetch(memberPage, shotPath, 'PATCH', { expected_revision: unassignedShot.revision, action: '取消分派后不得写入' });
    assert.equal(deniedWrite.status, 403, 'The actual API rejects a project member’s write after shot unassignment');
    const afterDeniedWrite = (await readBoard()).scenes.flatMap((scene) => scene.shots).find((shot) => shot.id === ids.shotId);
    assert.equal(afterDeniedWrite?.revision, unassignedShot.revision);
    assert.equal(afterDeniedWrite?.action, unassignedShot.action);
    await ownerFilter.selectOption('');
    await waitUntil(async () => await adminPage.locator('main article').count() === beforeAssignment.length, 'clear owner filter to restore every shot');
    await assign(String(ids.memberId));
    const restored = (await readBoard()).scenes.flatMap((scene) => scene.shots);
    for (const shot of restored) {
      const previous = beforeAssignment.find((item) => item.id === shot.id);
      assert(previous);
      assert.equal(shot.owner_user_id, previous.owner_user_id);
      assert.equal(shot.revision, previous.revision + (selectedIds.includes(shot.id) ? 2 : 0));
      assert.equal(shot.action, previous.action);
      assert.equal(shot.comment_count, previous.comment_count);
    }
    await memberPage.reload({ waitUntil: 'domcontentloaded' });
    await memberRow.waitFor({ state: 'visible' });
    await waitUntil(() => memberRow.getByLabel('画面动作').evaluate((input) => !(input as HTMLTextAreaElement).readOnly), 'assignment to restore the member’s shot edit scope');
    assert.equal(await memberRow.getByLabel('画面动作').inputValue(), finalServer.action);
    assert.equal(memberWrites.length, 4, 'Only the explicit rejected scope probe adds a request; assignment refreshes do not submit member edits');
    console.info('PASS: storyboard batch assignment updates only selected stable IDs, owner filtering follows persisted scope, and mobile edit access follows assignment');
  } finally {
    memberPage.off('request', observeWrite);
  }
}

async function verifyStoryboardCreateDrafts(
  adminPage: Page,
  page: Page,
  appBaseUrl: string,
  ids: { projectId: number; episodeId: number; sceneId: number; otherSceneId: number; beforeShotId: number; memberId: number },
) {
  responseData(await apiFetch(adminPage, `/api/drama/projects/${ids.projectId}/members`, 'PUT', {
    user_id: ids.memberId, project_role: 'director',
  }), 'Temporarily assign project director for draft acceptance');
  let directorAssigned = true;
  const writes: string[] = [];
  const observeWrite = (request: PlaywrightRequest) => {
    if (new URL(request.url()).pathname.startsWith('/api/drama/') && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method())) writes.push(request.method());
  };
  page.on('request', observeWrite);
  let releasePending: (() => void) | undefined;
  let pendingRoute: string | undefined;
  try {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(`${appBaseUrl}/drama/${ids.projectId}/episodes/${ids.episodeId}/storyboard`, { waitUntil: 'domcontentloaded' });
    const sceneTitle = page.getByLabel('场次名称', { exact: true });
    await sceneTitle.fill('权限复核期间保留的新场次');
    await page.getByLabel('场次号', { exact: true }).fill('9');
    await page.getByLabel('场次备注', { exact: true }).fill('未提交场次备注');
    const createForm = page.locator('main details').first();
    await createForm.locator('summary').press('Enter');
    await createForm.locator('textarea[name="action"]').fill('权限复核期间保留的新镜头');
    await createForm.getByLabel('目标时长（秒）', { exact: true }).fill('7.5');
    await createForm.getByRole('combobox', { name: '负责人', exact: true }).selectOption(String(ids.memberId));
    await createForm.getByRole('combobox', { name: '插入位置', exact: true }).selectOption(String(ids.beforeShotId));
    let expectedSceneNo = '9';
    const assertDrafts = async () => {
      await waitUntil(async () => (await sceneTitle.inputValue()) === '权限复核期间保留的新场次'
        && (await createForm.locator('textarea[name="action"]').inputValue()) === '权限复核期间保留的新镜头'
        && await createForm.getAttribute('open') !== null, 'new scene and shot drafts to survive refresh or remount');
      assert.equal(await page.getByLabel('场次号', { exact: true }).inputValue(), expectedSceneNo);
      assert.equal(await page.getByLabel('场次备注', { exact: true }).inputValue(), '未提交场次备注');
      assert.equal(await createForm.getByLabel('目标时长（秒）', { exact: true }).inputValue(), '7.5');
      assert.equal(await createForm.getByRole('combobox', { name: '负责人', exact: true }).inputValue(), String(ids.memberId));
      assert.equal(await createForm.getByRole('combobox', { name: '插入位置', exact: true }).inputValue(), String(ids.beforeShotId));
    };
    await refreshBrowserPermissions(page);
    await assertDrafts();
    await page.getByLabel('场次', { exact: true }).selectOption(String(ids.otherSceneId));
    await page.getByRole('heading', { name: '场 7 · 山路', exact: true }).waitFor({ state: 'visible' });
    await page.getByLabel('场次', { exact: true }).selectOption('');
    await assertDrafts();
    await page.getByRole('button', { name: '返回剧目', exact: true }).press('Enter');
    await page.getByRole('button', { name: '分镜表', exact: true }).press('Enter');
    await assertDrafts();
    assert.equal(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches), true);
    assert.equal(await page.locator('[data-page-transition]').first().evaluate((element) => getComputedStyle(element).animationName), 'none');
    const createAcrossRemount = async (endpoint: string, submit: () => Promise<unknown>) => {
      let paused = false;
      const gate = new Promise<void>((resolve) => { releasePending = resolve; });
      pendingRoute = `**${endpoint}`;
      await page.route(pendingRoute, async (route) => {
        if (route.request().method() === 'POST') {
          paused = true;
          await gate;
        }
        await route.continue();
      });
      const createdResponse = page.waitForResponse((response) => new URL(response.url()).pathname === endpoint && response.request().method() === 'POST');
      await submit();
      await waitUntil(async () => paused, 'create request held before the real API');
      await page.getByRole('button', { name: '返回剧目', exact: true }).press('Enter');
      await page.getByRole('button', { name: '分镜表', exact: true }).press('Enter');
      await assertDrafts();
      assert.equal(await page.getByRole('button', { name: '创建场次', exact: true }).isDisabled(), true);
      assert.equal(await createForm.getByRole('button', { name: '添加镜头', exact: true }).isDisabled(), true);
      releasePending?.();
      const response = await createdResponse;
      assert.equal(response.status(), 201, 'Creation reaches the actual API exactly once after the navigation');
      const result = { status: response.status(), body: await response.json() };
      await page.unroute(pendingRoute);
      pendingRoute = undefined;
      releasePending = undefined;
      return result;
    };
    await createAcrossRemount(`/api/drama/episodes/${ids.episodeId}/scenes`, async () => {
      await page.getByRole('button', { name: '创建场次', exact: true }).press('Enter');
    });
    await page.getByRole('heading', { name: '场 9 · 权限复核期间保留的新场次', exact: true }).waitFor({ state: 'visible' });
    await waitUntil(async () => (await sceneTitle.inputValue()) === '', 'confirmed scene draft to clear in the remounted route');
    expectedSceneNo = '10';
    await sceneTitle.fill('权限复核期间保留的新场次');
    await page.getByLabel('场次号', { exact: true }).fill(expectedSceneNo);
    await page.getByLabel('场次备注', { exact: true }).fill('未提交场次备注');
    const createdShot = responseData<{ shot: { id: number; action: string; owner_user_id: number; target_seconds: number } }>(await createAcrossRemount(`/api/drama/scenes/${ids.sceneId}/shots`, async () => {
      await createForm.getByRole('combobox', { name: '负责人', exact: true }).focus();
      await page.keyboard.press('Tab');
      assert.equal(await createForm.getByRole('button', { name: '添加镜头', exact: true }).evaluate((element) => element === document.activeElement), true);
      await page.keyboard.press('Enter');
    }), 'Create new shot across a route remount');
    assert.equal(createdShot.shot.action, '权限复核期间保留的新镜头');
    assert.equal(createdShot.shot.owner_user_id, ids.memberId);
    assert.equal(createdShot.shot.target_seconds, 7.5);
    await waitUntil(async () => (await createForm.locator('textarea[name="action"]').inputValue()) === '', 'confirmed shot draft to clear in the remounted route');
    const createdShotRow = page.locator(`#shot-${createdShot.shot.id}`);
    await createdShotRow.waitFor({ state: 'visible' });
    assert.equal(await createdShotRow.getByLabel('画面动作').inputValue(), '权限复核期间保留的新镜头');
    await createForm.locator('textarea[name="action"]').fill('权限复核期间保留的新镜头');
    await createForm.getByLabel('目标时长（秒）', { exact: true }).fill('7.5');
    await createForm.getByRole('combobox', { name: '负责人', exact: true }).selectOption(String(ids.memberId));
    await createForm.getByRole('combobox', { name: '插入位置', exact: true }).selectOption(String(ids.beforeShotId));
    responseData(await apiFetch(adminPage, `/api/drama/projects/${ids.projectId}/members/${ids.memberId}/director`, 'DELETE'), 'Revoke temporary project director');
    directorAssigned = false;
    await refreshBrowserPermissions(page);
    await assertDrafts();
    await waitUntil(() => sceneTitle.evaluate((input) => (input as HTMLInputElement).readOnly), 'new scene draft to become read-only after manager revoke');
    assert.equal(await createForm.locator('textarea[name="action"]').evaluate((input) => (input as HTMLTextAreaElement).readOnly), true);
    assert.equal(await page.getByRole('button', { name: '创建场次', exact: true }).isDisabled(), true);
    assert.equal(await createForm.getByRole('button', { name: '添加镜头', exact: true }).isDisabled(), true);
    await page.getByRole('button', { name: '清空场次草稿', exact: true }).press('Enter');
    await createForm.getByRole('button', { name: '清空镜头草稿', exact: true }).press('Enter');
    assert.equal(await createForm.locator('textarea[name="action"]').inputValue(), '');
    assert.deepEqual(writes, ['POST', 'POST'], 'Only the two explicit creates write; refresh, filtering, manager revoke and local discard never write');
    console.info('PASS: new storyboard drafts survive permission refresh and remount; pending keyboard creates remain locked across navigation and clear on confirmation; reduced motion, revoke and local discard preserve safety');
  } finally {
    releasePending?.();
    if (pendingRoute) await page.unroute(pendingRoute);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    page.off('request', observeWrite);
    if (directorAssigned) responseData(await apiFetch(adminPage, `/api/drama/projects/${ids.projectId}/members/${ids.memberId}/director`, 'DELETE'), 'Restore project writer scope');
  }
}

async function verifyMobileTopicAuditBrowser(
  page: Page,
  appBaseUrl: string,
  seeds: Awaited<ReturnType<typeof seedTemporaryDatabase>>,
  assigneeName: string,
) {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const scenario of seeds.mobileAuditTopics) {
    const directoryResponsePromise = page.waitForResponse((response) => (
      new URL(response.url()).pathname === `/api/topics/${scenario.id}/assignable-users` && response.request().method() === 'GET'
    ));
    await page.goto(`${appBaseUrl}/topics/${scenario.id}`, { waitUntil: 'domcontentloaded' });
    const titleField = page.getByLabel('选题标题', { exact: true });
    await titleField.waitFor({ state: 'visible' });
    await waitUntil(async () => (await titleField.inputValue()) === scenario.title, 'mobile topic title readback');
    assert.equal((await directoryResponsePromise).status(), 200, 'Mobile audit reads its scoped assignee directory from the real API');
    await page.getByRole('button', { name: '开始审核', exact: true }).click();
    await page.getByRole('button', { name: '通过', exact: true }).click();
    const assigneeSelect = page.locator('#mobile-topic-audit-assignee');
    await waitUntil(async () => assigneeSelect.locator('option').allTextContents().then((options) => options.includes(assigneeName)), 'mobile real assignee option');
    if (scenario.keepAssignee) {
      await page.getByText(`当前负责人：${assigneeName}`, { exact: true }).waitFor({ state: 'visible' });
      assert.equal(await assigneeSelect.inputValue(), '', 'A blank optional mobile assignment retains the current owner');
    } else {
      await assigneeSelect.selectOption({ label: assigneeName });
    }
    await page.getByLabel('审核意见（选填）', { exact: true }).fill('B6 手机审核真实接口验收');
    const width = await page.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth, body: document.body.scrollWidth }));
    assert(width.document <= width.viewport + 1 && width.body <= width.viewport + 1, `Mobile audit overflows at 390px: ${JSON.stringify(width)}`);
    await page.evaluate((pathname) => {
      const target = window as Window & { __xmtMobileAuditCapture?: { original: typeof fetch; bodies: Promise<string>[] } };
      const original = window.fetch;
      const bodies: Promise<string>[] = [];
      target.__xmtMobileAuditCapture = { original, bodies };
      window.fetch = (input, init) => {
        const url = input instanceof Request ? input.url : String(input);
        const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
        if (new URL(url, location.href).pathname === pathname && method.toUpperCase() === 'POST') {
          bodies.push(typeof init?.body === 'string'
            ? Promise.resolve(init.body)
            : input instanceof Request && init?.body == null ? input.clone().text()
              : Promise.resolve('{"unreadableBody":true}'));
        }
        return original(input, init);
      };
    }, `/api/topics/${scenario.id}/audit`);
    const auditResponsePromise = page.waitForResponse((response) => (
      new URL(response.url()).pathname === `/api/topics/${scenario.id}/audit` && response.request().method() === 'POST'
    ));
    await page.getByRole('button', { name: '确认通过选题', exact: true }).click();
    const auditResponse = await auditResponsePromise;
    assert.equal(auditResponse.status(), 200, 'Mobile audit must persist through the real API');
    const observedBodies = await page.evaluate(async () => {
      const target = window as Window & { __xmtMobileAuditCapture?: { original: typeof fetch; bodies: Promise<string>[] } };
      const capture = target.__xmtMobileAuditCapture;
      if (!capture) throw new Error('Mobile audit request observation is missing');
      window.fetch = capture.original;
      delete target.__xmtMobileAuditCapture;
      return Promise.all(capture.bodies);
    });
    assert.equal(observedBodies.length, 1, 'Each mobile audit sends exactly one request');
    const requestBody = JSON.parse(observedBodies[0]!) as Record<string, unknown>;
    assert.equal(requestBody.status, 'approved', 'The observed request body contains the selected approval');
    if (scenario.keepAssignee) assert.equal(Object.hasOwn(requestBody, 'assignee_id'), false, 'Blank mobile assignment omits assignee_id');
    else assert.equal(Number(requestBody.assignee_id), seeds.memberId, 'Explicit mobile assignment sends the chosen member ID');
    const readback = responseData<{ status: string; assignee_id: number }>(
      await apiFetch(page, `/api/topics/${scenario.id}`), 'Read mobile audit back',
    );
    assert.equal(readback.status, 'approved');
    assert.equal(Number(readback.assignee_id), seeds.memberId, 'Mobile audit preserves or changes the owner as selected');
    await page.getByRole('button', { name: '开始审核', exact: true }).waitFor({ state: 'detached' });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await titleField.waitFor({ state: 'visible' });
    await waitUntil(async () => (await titleField.inputValue()) === scenario.title, 'reloaded mobile topic title');
    await page.locator('main').getByText('负责人', { exact: true }).locator('..').getByText(assigneeName, { exact: true }).waitFor({ state: 'visible' });
    assert.equal(await page.getByRole('button', { name: '开始审核', exact: true }).count(), 0, 'Reloaded approved topics do not offer another audit');
    console.info(`PASS: mobile audit ${scenario.keepAssignee ? 'kept the current assignee' : 'persisted the selected assignee'} after API readback and reload`);
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
}

async function main() {
  const tempRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'xmt-ci-real-api-browser-'));
  const databasePath = path.join(tempRoot, 'isolated-xmt.sqlite');
  assertNeverSecretPath(databasePath);
  let api: ChildProcess | null = null;
  let vite: ChildProcess | null = null;
  let browser: Browser | null = null;
  let adminContext: BrowserContext | null = null;
  let memberContext: BrowserContext | null = null;
  let scopeContext: BrowserContext | null = null;
  let dbClient: { close?: () => Promise<void> } | null = null;
  try {
    await Promise.all([assertPortFree(API_PORT), assertPortFree(VITE_PORT)]);
    const seeds = await seedTemporaryDatabase(databasePath);
    dbClient = seeds.db as unknown as { close?: () => Promise<void> };
    const env = { ...process.env, HOST: API_HOST, PORT: String(API_PORT), XMT_DB_PATH: databasePath };

    api = startProcess(['--import', 'tsx', 'api/server.ts'], env);
    const hasCerts = fs.existsSync(path.join(process.cwd(), 'certs/server.key'))
      && fs.existsSync(path.join(process.cwd(), 'certs/server.cert'));
    const protocol = hasCerts ? 'https' : 'http';
    const apiBaseUrl = `${protocol}://localhost:${API_PORT}`;
    await waitForHttp(`${apiBaseUrl}/api/health`);

    vite = startProcess(['node_modules/vite/bin/vite.js', '--host', VITE_HOST, '--port', String(VITE_PORT), '--strictPort'], env);
    const appBaseUrl = `${protocol}://127.0.0.1:${VITE_PORT}`;
    await waitForHttp(appBaseUrl);

    if (process.env.XMT_REAL_API_BROWSER_SMOKE_MCP_FIXTURE === '1') {
      console.info(`Playwright MCP fixture ready: ${appBaseUrl}`);
      console.info(JSON.stringify({
        admin: { username: seeds.adminUsername, password: seeds.password },
        member: { username: seeds.memberUsername, password: seeds.password },
        roleOnly: { username: seeds.roleOnlyUsername },
        scoped: { username: seeds.scopedUsername, password: seeds.password },
        topicId: 11,
      }));
      await new Promise<void>((resolve) => {
        process.once('SIGINT', resolve);
        process.once('SIGTERM', resolve);
      });
      return;
    }

    browser = await chromium.launch({ headless: true });
    adminContext = await browser.newContext({ baseURL: appBaseUrl, ignoreHTTPSErrors: true, viewport: { width: 1440, height: 1000 } });
    memberContext = await browser.newContext({ baseURL: appBaseUrl, ignoreHTTPSErrors: true, viewport: { width: 1440, height: 1000 } });
    const adminPage = await adminContext.newPage();
    let memberPage = await memberContext.newPage();
    scopeContext = await browser.newContext({ baseURL: appBaseUrl, ignoreHTTPSErrors: true, viewport: { width: 1_440, height: 1_000 } });
    const scopePage = await scopeContext.newPage();
    const memberWrites: string[] = [];
    memberPage.on('request', (request) => {
      if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method()) && new URL(request.url()).pathname.startsWith('/api/topics/')) {
        memberWrites.push(`${request.method()} ${new URL(request.url()).pathname}`);
      }
    });

    console.info('Real API browser smoke: authenticating isolated CI users');
    await adminPage.goto(`${appBaseUrl}/login`, { waitUntil: 'domcontentloaded' });
    await adminPage.locator('#login-username:visible').fill(seeds.adminUsername);
    await adminPage.locator('#login-password:visible').fill('incorrect-test-password');
    await adminPage.locator('form:visible button[type="submit"]').click();
    await adminPage.getByRole('alert').filter({ hasText: '登录未完成' }).waitFor({ state: 'visible' });
    await Promise.all([
      adminPage.getByText('登录成功', { exact: true }).waitFor({ state: 'visible', timeout: 20000 }),
      login(adminPage, appBaseUrl, seeds.adminUsername, seeds.password),
      login(memberPage, appBaseUrl, seeds.memberUsername, seeds.password),
    ]);
    assert.equal(await adminPage.getByText('登录未完成', { exact: true }).count(), 0, 'Failed login must not leave a stale toast after success');
    await verifyCalendarSessionIsolation(adminPage, memberPage, appBaseUrl);
    console.info('Real API browser smoke: checking production navigation and independent history recovery');
    await adminPage.goto(`${appBaseUrl}/topics?view=board`, { waitUntil: 'domcontentloaded' });
    await adminPage.getByText(seeds.productionTopicTitle, { exact: true }).click();
    await adminPage.waitForURL((url) => url.pathname === `/production/${seeds.productionId}`);
    await adminPage.getByRole('heading', { name: seeds.productionTopicTitle, exact: true }).waitFor({ state: 'visible' });
    const historyFailurePattern = `**/api/workflow/production/${seeds.productionId}/history?*`;
    // An unsaved local draft locks writes but must not prevent a read-only history retry.
    const draftStorageKey = `xmt:safe-draft:v1:user:${seeds.adminId}:production:${seeds.productionId}`;
    await adminPage.evaluate((key) => {
      localStorage.setItem(key, JSON.stringify({ savedAt: Date.now(), value: 'CI 保留的本机草稿' }));
    }, draftStorageKey);
    await adminPage.route(historyFailurePattern, (route) => route.fulfill({
      status: 400, json: { success: false, message: '请求参数不合法' },
    }));
    await adminPage.reload({ waitUntil: 'domcontentloaded' });
    await adminPage.getByRole('heading', { name: seeds.productionTopicTitle, exact: true }).waitFor({ state: 'visible' });
    await adminPage.getByText('版本历史暂不可用，请重试读取。', { exact: true }).waitFor({ state: 'visible' });
    await adminPage.unroute(historyFailurePattern);
    await adminPage.getByRole('button', { name: '重新读取版本历史' }).click({ timeout: 5_000 });
    await adminPage.getByText('版本历史暂不可用，请重试读取。', { exact: true }).waitFor({ state: 'hidden' });
    assert.equal(await adminPage.evaluate((key) => JSON.parse(localStorage.getItem(key) || '{}').value, draftStorageKey),
      'CI 保留的本机草稿', 'Reading history must preserve the unsaved draft');
    await adminPage.evaluate((key) => localStorage.removeItem(key), draftStorageKey);
    await adminPage.goto(`${appBaseUrl}/production/12abc`, { waitUntil: 'domcontentloaded' });
    await adminPage.getByText('创作链接中的编号无效，请返回创作管理重新选择。', { exact: true }).waitFor({ state: 'visible' });
    await adminPage.getByRole('button', { name: '返回创作管理' }).click();
    await adminPage.waitForURL((url) => url.pathname === '/production');
    console.info('Real API browser smoke: checking direct topic access for supplemental content permissions and mobile scope feedback');
    await verifyContentRecordScopeBrowser(scopePage, appBaseUrl, seeds);
    console.info('Real API browser smoke: changing only an enabled double-role member name, then logging in again');
    await adminPage.goto(`${appBaseUrl}/users`, { waitUntil: 'domcontentloaded' });
    await adminPage.getByRole('heading', { name: '人员管理', exact: true }).waitFor({ state: 'visible' });
    const memberRoleCodesBefore = await seeds.db.execute({
      sql: `SELECT r.code FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = ? ORDER BY r.code`,
      args: [seeds.memberId],
    });
    const memberRoleCodes = memberRoleCodesBefore.rows.map((row) => String(row.code));
    assert(memberRoleCodes.includes('member') && memberRoleCodes.includes(seeds.secondaryRoleCode), 'Test member must start with both its primary and attached roles');
    await adminPage.getByRole('button', { name: `编辑用户 ${seeds.memberUsername}`, exact: true }).click();
    const memberNameInput = adminPage.locator('#edit-user-name');
    await memberNameInput.waitFor({ state: 'visible' });
    assert.equal(await adminPage.locator('#enabled').isChecked(), true, 'Enabled member must load as a checked boolean without editing the control');
    const updatedName = 'CI 浏览器成员姓名更新验收';
    await memberNameInput.fill(updatedName);
    const memberUpdatePath = `/api/users/${seeds.memberId}`;
    const memberUpdateResponsePromise = adminPage.waitForResponse((response) => (
      new URL(response.url()).pathname === memberUpdatePath && response.request().method() === 'PUT'
    ));
    await adminPage.getByRole('dialog').getByRole('button', { name: '保存', exact: true }).click();
    const memberUpdateResponse = await memberUpdateResponsePromise;
    assert.equal(memberUpdateResponse.status(), 200, 'Changing only an enabled member name must succeed through the real user API');
    await assertUserUpdateRequestShape(
      seeds.db, seeds.memberId, { name: updatedName }, false,
      'Server-recorded name-only request fingerprint must exclude role, activation, email, and password fields',
    );
    const storedMember = await seeds.db.execute({
      sql: 'SELECT name, role, enabled FROM users WHERE id = ?',
      args: [seeds.memberId],
    });
    assert.equal(storedMember.rows[0]?.name, updatedName, 'The edited member name is persisted in the real test database');
    assert.equal(storedMember.rows[0]?.role, 'member', 'The primary role remains unchanged');
    assert.equal(Number(storedMember.rows[0]?.enabled), 1, 'The enabled member remains enabled');
    const memberRoleCodesAfter = await seeds.db.execute({
      sql: `SELECT r.code FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = ? ORDER BY r.code`,
      args: [seeds.memberId],
    });
    assert.deepEqual(memberRoleCodesAfter.rows.map((row) => String(row.code)), memberRoleCodes, 'Profile-only edits preserve all attached roles');
    const currentSessionUser = responseData<{ id: number; name: string }>(
      await apiFetch(memberPage, '/api/auth/me'), 'Read the existing member session after a name-only update',
    );
    assert.equal(currentSessionUser.id, seeds.memberId, 'A name-only update keeps the existing member session valid');
    assert.equal(currentSessionUser.name, updatedName, 'The existing session reads back the changed member name');
    const currentSessionPermissions = responseData<string[]>(
      await apiFetch(memberPage, '/api/permissions/my'), 'Read existing member permissions after a name-only update',
    );
    assert(currentSessionPermissions.includes('analytics:create'), 'The existing session keeps the distinctive permission from the attached role');

    await memberPage.getByRole('button', { name: '退出登录', exact: true }).click();
    await memberPage.waitForURL((url) => url.pathname === '/login', { timeout: 15_000 });
    await login(memberPage, appBaseUrl, seeds.memberUsername, seeds.password);
    const reauthenticatedUser = responseData<{ id: number; name: string }>(
      await apiFetch(memberPage, '/api/auth/me'), 'Read the member session after logging in again',
    );
    assert.equal(reauthenticatedUser.id, seeds.memberId, 'The edited member can log in again');
    assert.equal(reauthenticatedUser.name, updatedName, 'The new session reads back the changed name');
    const reauthenticatedPermissions = responseData<string[]>(
      await apiFetch(memberPage, '/api/permissions/my'), 'Read member permissions after logging in again',
    );
    assert(reauthenticatedPermissions.includes('analytics:create'), 'The attached-role permission survives a name-only update and re-login');
    const reauthenticatedRoles = responseData<Array<{ code: string }>>(
      await apiFetch(adminPage, `/api/roles/user/${seeds.memberId}`), 'Read attached roles after member re-login',
    );
    assert.deepEqual(reauthenticatedRoles.map((role) => role.code).sort(), memberRoleCodes, 'Both roles remain assigned after the member logs in again');

    console.info('Real API browser smoke: changing only an enabled account role without toggling activation');
    await adminPage.getByRole('button', { name: `编辑用户 ${seeds.roleOnlyUsername}`, exact: true }).click();
    const enabledRoleCheckbox = adminPage.locator('#enabled');
    await enabledRoleCheckbox.waitFor({ state: 'visible' });
    assert.equal(await enabledRoleCheckbox.isChecked(), true, 'Enabled role-edit account must load as a checked boolean');
    await adminPage.locator('#user-role').selectOption('camera');
    const enabledRoleUpdatePath = `/api/users/${seeds.roleOnlyUserId}`;
    const enabledRoleResponsePromise = adminPage.waitForResponse((response) => (
      new URL(response.url()).pathname === enabledRoleUpdatePath && response.request().method() === 'PUT'
    ));
    await adminPage.getByRole('dialog').getByRole('button', { name: '保存', exact: true }).click();
    const enabledRoleResponse = await enabledRoleResponsePromise;
    assert.equal(enabledRoleResponse.status(), 200, 'Role-only edits must succeed for an enabled account');
    await assertUserUpdateRequestShape(
      seeds.db, seeds.roleOnlyUserId, { role: 'camera' }, true,
      'Server-recorded enabled role-only request fingerprint must exclude name, activation, email, and password fields',
    );
    assert.deepEqual(await seeds.db.execute({
      sql: 'SELECT name, role, enabled FROM users WHERE id = ?',
      args: [seeds.roleOnlyUserId],
    }).then((result) => result.rows[0]), { name: 'CI 启用角色编辑成员', role: 'camera', enabled: 1 });
    const enabledRoleCodesAfter = await seeds.db.execute({
      sql: `SELECT r.code FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = ? ORDER BY r.code`,
      args: [seeds.roleOnlyUserId],
    });
    assert.deepEqual(enabledRoleCodesAfter.rows.map((row) => String(row.code)), ['camera'], 'An explicit role-only edit replaces the enabled account primary role');
    const enabledRoleReadback = responseData<{ enabled: boolean; role: string }>(
      await apiFetch(adminPage, `/api/users/${seeds.roleOnlyUserId}`), 'Read the enabled account after its role-only edit',
    );
    assert.equal(enabledRoleReadback.enabled, true, 'Enabled account reads remain strict booleans after a role-only edit');
    assert.equal(enabledRoleReadback.role, 'camera');

    console.info('Real API browser smoke: editing a disabled account name and role without enabling it');
    const disabledRoleCodesBefore = await seeds.db.execute({
      sql: `SELECT r.code FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = ? ORDER BY r.code`,
      args: [seeds.disabledUserId],
    });
    assert.deepEqual(disabledRoleCodesBefore.rows.map((row) => String(row.code)), ['member']);
    await adminPage.getByRole('button', { name: `编辑用户 ${seeds.disabledUsername}`, exact: true }).click();
    const disabledEnabledCheckbox = adminPage.locator('#enabled');
    await disabledEnabledCheckbox.waitFor({ state: 'visible' });
    assert.equal(await disabledEnabledCheckbox.isChecked(), false, 'Disabled member must load as an unchecked boolean');
    const updatedDisabledName = 'CI 停用成员姓名更新验收';
    await adminPage.locator('#edit-user-name').fill(updatedDisabledName);
    const disabledUpdatePath = `/api/users/${seeds.disabledUserId}`;
    const disabledNameResponsePromise = adminPage.waitForResponse((response) => (
      new URL(response.url()).pathname === disabledUpdatePath && response.request().method() === 'PUT'
    ));
    await adminPage.getByRole('dialog').getByRole('button', { name: '保存', exact: true }).click();
    const disabledNameResponse = await disabledNameResponsePromise;
    assert.equal(disabledNameResponse.status(), 200, 'Name-only edits must succeed for a disabled account');
    await assertUserUpdateRequestShape(
      seeds.db, seeds.disabledUserId, { name: updatedDisabledName }, false,
      'Server-recorded disabled name-only request fingerprint must exclude role, activation, email, and password fields',
    );
    assert.deepEqual(await seeds.db.execute({
      sql: 'SELECT name, role, enabled FROM users WHERE id = ?',
      args: [seeds.disabledUserId],
    }).then((result) => result.rows[0]), { name: updatedDisabledName, role: 'member', enabled: 0 });
    const disabledRoleCodesAfterName = await seeds.db.execute({
      sql: `SELECT r.code FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = ? ORDER BY r.code`,
      args: [seeds.disabledUserId],
    });
    assert.deepEqual(disabledRoleCodesAfterName.rows.map((row) => String(row.code)), ['member'], 'Name-only edit preserves the disabled account role relation');

    await adminPage.getByRole('button', { name: `编辑用户 ${seeds.disabledUsername}`, exact: true }).click();
    await disabledEnabledCheckbox.waitFor({ state: 'visible' });
    assert.equal(await disabledEnabledCheckbox.isChecked(), false, 'The account must remain disabled before its role-only edit');
    await adminPage.locator('#user-role').selectOption('camera');
    const disabledRoleResponsePromise = adminPage.waitForResponse((response) => (
      new URL(response.url()).pathname === disabledUpdatePath && response.request().method() === 'PUT'
    ));
    await adminPage.getByRole('dialog').getByRole('button', { name: '保存', exact: true }).click();
    const disabledRoleResponse = await disabledRoleResponsePromise;
    assert.equal(disabledRoleResponse.status(), 200, 'Role-only edits must succeed for a disabled account');
    await assertUserUpdateRequestShape(
      seeds.db, seeds.disabledUserId, { role: 'camera' }, true,
      'Server-recorded disabled role-only request fingerprint must exclude name, activation, email, and password fields',
    );
    assert.deepEqual(await seeds.db.execute({
      sql: 'SELECT name, role, enabled FROM users WHERE id = ?',
      args: [seeds.disabledUserId],
    }).then((result) => result.rows[0]), { name: updatedDisabledName, role: 'camera', enabled: 0 });
    const disabledRoleCodesAfter = await seeds.db.execute({
      sql: `SELECT r.code FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = ? ORDER BY r.code`,
      args: [seeds.disabledUserId],
    });
    assert.deepEqual(disabledRoleCodesAfter.rows.map((row) => String(row.code)), ['camera'], 'Only the explicit role change replaces the disabled account role');
    const disabledReadback = responseData<{ enabled: boolean }>(
      await apiFetch(adminPage, `/api/users/${seeds.disabledUserId}`), 'Read the disabled account after profile edits',
    );
    assert.equal(disabledReadback.enabled, false, 'Disabled account reads remain strict booleans after editing');

    console.info('Real API browser smoke: separating operation permissions from primary-role content scope');
    await adminPage.goto(`${appBaseUrl}/permissions`, { waitUntil: 'domcontentloaded' });
    await adminPage.getByRole('heading', { name: '角色权限管理', exact: true }).waitFor({ state: 'visible' });
    const memberContentScope = await adminPage.getByTestId('role-content-scope-member').innerText();
    assert.match(memberContentScope, /查看：所有内容记录/);
    assert.match(memberContentScope, /编辑：本人创建、负责人或参与的记录/);
    const additionalRoleContentScope = await adminPage.getByTestId(`role-content-scope-${seeds.secondaryRoleCode}`).innerText();
    assert.match(additionalRoleContentScope, /查看：本人创建、负责人或参与的记录/);
    assert.match(additionalRoleContentScope, /编辑：本人创建、负责人或参与的记录/);
    await adminPage.getByText('操作权限决定可执行的动作；内容记录范围按账号主角色决定，附加角色不会扩大范围。服务器仍会逐条核验记录权限。', { exact: true }).waitFor({ state: 'visible' });

    console.info('Real API browser smoke: verifying the short-drama project, episode, assignment, and immutable-final flow');
    await verifyDramaProjectBrowser(adminPage, memberPage, appBaseUrl, seeds);
    const mobileMemberPage = memberPage;
    memberPage = await memberContext.newPage();
    const desktopPermissionsResponse = memberPage.waitForResponse((response) => (
      new URL(response.url()).pathname === '/api/permissions/my' && response.request().method() === 'GET'
    ));
    await login(memberPage, appBaseUrl, seeds.memberUsername, seeds.password);
    assert.equal((await desktopPermissionsResponse).status(), 200, 'Desktop member page must load permissions from the real API');
    await memberPage.getByRole('navigation', { name: '侧边导航' }).getByRole('button', { name: '内容生产', exact: true }).waitFor({ state: 'visible' });
    await mobileMemberPage.close();
    const nav = memberPage.getByRole('navigation', { name: '侧边导航' });
    const initialPermissions = responseData<string[]>(await apiFetch(memberPage, '/api/permissions/my'), 'Read initial member permissions');
    assert(!initialPermissions.includes('user:view'), 'Member starts without user:view in the real API');
    await nav.getByRole('button', { name: '内容生产', exact: true }).waitFor({ state: 'visible' });
    assert.equal(await nav.getByRole('button', { name: '组织权限', exact: true }).count(), 0, 'user:view menu must be hidden before grant');

    const memberRole = responseData<Array<{ id: number; code: string; permissions: Array<{ id: number; code: string }> }>>(
      await apiFetch(adminPage, '/api/roles'), 'Read roles',
    ).find((role) => role.code === 'member');
    assert(memberRole, 'Member role was not returned by the real API');
    const permissionData = responseData<{ permissions: Array<{ id: number; code: string }> }>(
      await apiFetch(adminPage, '/api/permissions'), 'Read permissions',
    );
    const userView = permissionData.permissions.find((permission) => permission.code === 'user:view');
    const topicUpdate = permissionData.permissions.find((permission) => permission.code === 'topic:update');
    const productionView = permissionData.permissions.find((permission) => permission.code === 'production:view');
    assert(userView && topicUpdate && productionView, 'Required permissions were not returned by the real API');

    const updateMemberRole = async (permissionIds: number[]) => {
      const result = await apiFetch(adminPage, `/api/roles/${memberRole.id}`, 'PUT', { permission_ids: permissionIds });
      responseData(result, 'Update member role permissions');
    };
    const currentPermissionIds = memberRole.permissions.map((permission) => Number(permission.id));
    await updateMemberRole([...new Set([...currentPermissionIds, Number(userView.id)])]);
    const grantedPermissions = await refreshBrowserPermissions(memberPage);
    assert(grantedPermissions.includes('user:view'), 'Foreground refresh must observe the granted user:view permission');
    await waitUntil(async () => nav.getByRole('button', { name: '系统管理', exact: true }).count().then((count) => count > 0), 'system-management section to appear after grant');
    await nav.getByRole('button', { name: '系统管理', exact: true }).click();
    await waitUntil(async () => nav.getByRole('button', { name: '组织权限', exact: true }).count().then((count) => count > 0), 'user:view menu to appear after grant');
    const usersReadResponse = memberPage.waitForResponse((response) => new URL(response.url()).pathname === '/api/users' && response.request().method() === 'GET');
    await nav.getByRole('button', { name: '组织权限', exact: true }).click();
    await memberPage.waitForURL((url) => url.pathname === '/users', { timeout: 15_000 });
    const usersReadStatus = (await usersReadResponse).status();
    assert.equal(usersReadStatus, 200, 'Granted member must read the real user list');

    await updateMemberRole(currentPermissionIds);
    const revokedPermissions = await refreshBrowserPermissions(memberPage);
    assert(!revokedPermissions.includes('user:view'), 'Foreground refresh must observe the revoked user:view permission');
    await waitUntil(async () => nav.getByRole('button', { name: '组织权限', exact: true }).count().then((count) => count === 0), 'user:view menu to disappear after revoke');
    await waitVisible(memberPage, 'text=你暂时没有访问这个页面的权限', 'user:view route guard after revoke');

    console.info('Real API browser smoke: checking production view grants on desktop and mobile');
    for (const viewport of [{ width: 1440, height: 1000 }, { width: 390, height: 844 }]) {
      await memberPage.setViewportSize(viewport);
      const contentPath = viewport.width < 600 ? '/production/content' : '/production';
      const productionList = viewport.width < 600
        ? memberPage.getByRole('heading', { name: '稿件与协作编辑', exact: true })
        : memberPage.getByRole('textbox', { name: '搜索创作记录' });
      await memberPage.goto(`${appBaseUrl}${contentPath}`, { waitUntil: 'domcontentloaded' });
      await productionList.waitFor({ state: 'visible' });
      await updateMemberRole(currentPermissionIds.filter((id) => id !== Number(productionView.id)));
      const revoked = await refreshBrowserPermissions(memberPage);
      assert(!revoked.includes('production:view') && revoked.includes('production:update'),
        'Update permission must not imply view permission');
      await waitVisible(memberPage, 'text=你暂时没有访问这个页面的权限', 'production route after view revocation');
      for (const endpoint of ['/api/workflow/production', `/api/workflow/production/${seeds.productionId}`]) {
        assert.equal((await apiFetch(memberPage, endpoint)).status, 403, 'Revoked view permission must deny the real API');
      }
      if (viewport.width >= 600) {
        assert.equal(await memberPage.getByRole('navigation', { name: '侧边导航' })
          .getByRole('button', { name: '创作管理', exact: true }).count(), 0, 'Revoked production navigation must disappear');
      }
      await memberPage.reload({ waitUntil: 'domcontentloaded' });
      await waitVisible(memberPage, 'text=你暂时没有访问这个页面的权限', 'production direct route stays denied after reload');
      await updateMemberRole(currentPermissionIds);
      const restored = await refreshBrowserPermissions(memberPage);
      assert(restored.includes('production:view'), 'Restored production:view must be visible to the same session');
      await productionList.waitFor({ state: 'visible' });
      assert.equal((await apiFetch(memberPage, '/api/workflow/production')).status, 200);
    }
    await memberPage.setViewportSize({ width: 1440, height: 1000 });

    console.info('Real API browser smoke: verifying draft preservation after edit permission revoke');
    await memberPage.goto(`${appBaseUrl}/topics/11`, { waitUntil: 'domcontentloaded' });
    await waitVisible(memberPage, 'button:has-text("编辑选题")', 'topic detail edit action');
    await memberPage.getByRole('button', { name: '编辑选题', exact: true }).click();
    const titleInput = memberPage.locator('#topic-title');
    await titleInput.waitFor({ state: 'visible' });
    const draftTitle = `${seeds.topic11Title} - 未提交草稿保留验收`;
    await titleInput.fill(draftTitle);
    memberWrites.length = 0;

    const memberPermissions = memberRole.permissions.map((permission) => Number(permission.id)).filter((id) => id !== Number(topicUpdate.id));
    await updateMemberRole(memberPermissions);
    const editRevokedPermissions = await refreshBrowserPermissions(memberPage);
    assert(!editRevokedPermissions.includes('topic:update'), 'Foreground refresh must observe revoked topic:update permission');
    await waitUntil(() => memberPage.evaluate(() => {
      const titleField = document.querySelector<HTMLInputElement>('#topic-title');
      const saveButton = Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find((button) => button.textContent?.trim() === '保存');
      const editButton = Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find((button) => button.textContent?.includes('编辑选题'));
      const permissionNotice = document.querySelector('[data-testid="topic-permission-write-blocked"]');
      return !editButton && Boolean(titleField?.readOnly) && Boolean(permissionNotice) && Boolean(saveButton?.disabled);
    }), 'topic editor to reflect revoked update permission');
    const renderedDraft = await memberPage.evaluate((expectedDraft) => {
      const titleField = document.querySelector<HTMLInputElement>('#topic-title');
      const bodyText = document.body.innerText;
      return {
        inputValue: titleField?.value ?? null,
        bodyContainsDraft: bodyText.includes(expectedDraft),
        url: location.pathname,
        excerpt: bodyText.slice(0, 2_000),
      };
    }, draftTitle);
    const draftIsRecoverable = renderedDraft.inputValue === draftTitle || renderedDraft.bodyContainsDraft;
    assert(draftIsRecoverable, `Unsaved title draft must remain visible or recoverable after permission revoke; editor state: ${JSON.stringify(renderedDraft)}`);
    const editorSaveButtons = await memberPage.evaluate(() => Array.from(document.querySelectorAll<HTMLButtonElement>('button'))
      .filter((button) => button.textContent?.trim() === '保存'
        && Array.from(button.parentElement?.querySelectorAll('button') || []).some((sibling) => sibling !== button && sibling.textContent?.trim() === '取消'))
      .map((button) => ({ disabled: button.disabled, visible: button.getClientRects().length > 0 })));
    assert(editorSaveButtons.length === 0 || editorSaveButtons.every((button) => button.disabled), `Topic editor save action must be absent or disabled after permission revoke: ${JSON.stringify(editorSaveButtons)}`);
    await delay(500);
    assert.deepEqual(memberWrites, [], `No topic write request may be sent after revocation: ${memberWrites.join(', ')}`);
    const deniedTopicWrite = await apiFetch(memberPage, '/api/topics/11', 'PUT', {});
    assert.equal(deniedTopicWrite.status, 403, 'The real API must reject the next topic write after permission revocation');
    const unchangedTopic = responseData<{ title: string }>(await apiFetch(memberPage, '/api/topics/11'), 'Read unchanged topic after revoke');
    assert.equal(unchangedTopic.title, seeds.topic11Title, 'Server topic must remain unchanged while the draft is blocked');

    // Restore update permission for the independent association-search smoke.
    await updateMemberRole(currentPermissionIds);
    const editRestoredPermissions = await refreshBrowserPermissions(memberPage);
    assert(editRestoredPermissions.includes('topic:update'), 'Foreground refresh must observe restored topic:update permission');
    await waitUntil(async () => nav.getByRole('button', { name: '组织权限', exact: true }).count().then((count) => count === 0), 'user:view remains revoked');

    console.info('Real API browser smoke: submitting audit with a real assignee');
    let assignableUsersStatus = 0;
    const assignableUsersResponse = adminPage.waitForResponse((response) => new URL(response.url()).pathname === `/api/topics/${seeds.auditTopicId}/assignable-users`);
    await adminPage.goto(`${appBaseUrl}/topics/${seeds.auditTopicId}?action=audit`, { waitUntil: 'domcontentloaded' });
    await waitVisible(adminPage, '[role="dialog"] h2:text("审核选题")', 'audit dialog');
    assignableUsersStatus = (await assignableUsersResponse).status();
    assert.equal(assignableUsersStatus, 200, 'Audit dialog must read assignable users from the real API');
    const assigneeSelect = adminPage.locator('#topic-audit-assignee');
    await assigneeSelect.waitFor({ state: 'visible' });
    await waitUntil(async () => assigneeSelect.locator('option').allTextContents().then((options) => options.includes(updatedName)), 'real assignee option after profile update');
    await assigneeSelect.selectOption({ label: updatedName });
    await adminPage.locator('#topic-audit-comment').fill('B6 浏览器验收：真实提交并核对负责人');
    const auditResponsePromise = adminPage.waitForResponse((response) => new URL(response.url()).pathname === `/api/topics/${seeds.auditTopicId}/audit` && response.request().method() === 'POST');
    await adminPage.getByRole('button', { name: '通过审核', exact: true }).click();
    const auditResponse = await auditResponsePromise;
    assert.equal(auditResponse.status(), 200, 'Audit must be submitted to the real API successfully');
    const auditedTopic = responseData<{ status: string; assignee_id: number }>(
      await apiFetch(adminPage, `/api/topics/${seeds.auditTopicId}`), 'Read audited topic back',
    );
    assert.equal(auditedTopic.status, 'approved', 'Audit status must persist as approved');
    assert.equal(Number(auditedTopic.assignee_id), seeds.memberId, 'Assigned responsible user must persist on the topic');

    console.info('Real API browser smoke: checking mobile audit keeps or changes the assignee');
    await verifyMobileTopicAuditBrowser(adminPage, appBaseUrl, seeds, updatedName);

    console.info('Real API browser smoke: searching association records 11 and 101');
    await memberPage.goto(`${appBaseUrl}/shooting`, { waitUntil: 'domcontentloaded' });
    const addPlanButton = await waitVisible(memberPage, 'button:has-text("添加制作计划")', 'shooting creation action');
    await addPlanButton.click();
    const associationInput = memberPage.locator('#shooting-create-topic-id');
    await associationInput.waitFor({ state: 'visible' });
    const verifyAssociation = async (title: string, expectedId: number) => {
      await associationInput.fill(title);
      const option = memberPage.getByRole('option', { name: new RegExp(title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) });
      await waitUntil(async () => option.count().then((count) => count === 1), `association search result for ${title}`);
      await option.click();
      assert.equal(await memberPage.locator('input[name="topic_id"][type="hidden"]').inputValue(), String(expectedId), `Selected association must resolve to topic #${expectedId}`);
    };
    await verifyAssociation(seeds.topic11Title, 11);
    await verifyAssociation(seeds.topic101Title, 101);

    console.info('Real API browser smoke: checking cross-page production and publishing search');
    for (const [route, label] of [['production', '搜索创作记录'], ['publishing', '搜索发布记录']] as const) {
      await adminPage.goto(`${appBaseUrl}/${route}`, { waitUntil: 'domcontentloaded' });
      const search = adminPage.getByRole('textbox', { name: label });
      await search.waitFor({ state: 'visible' });
      await adminPage.getByText('CI-跨页搜索填充', { exact: true }).first().waitFor({ state: 'visible' });
      assert.equal(await adminPage.getByText(seeds.productionTopicTitle, { exact: true }).count(), 0, 'Target starts outside the first page');
      const responsePromise = adminPage.waitForResponse((response) => {
        const url = new URL(response.url());
        return url.pathname === `/api/workflow/${route}` && url.searchParams.get('list_query') === seeds.productionTopicTitle;
      });
      await search.fill(seeds.productionTopicTitle);
      const response = await responsePromise;
      assert.equal(response.status(), 200);
      const result = await response.json() as { pagination: { total: number } };
      assert.equal(result.pagination.total, 1);
      await adminPage.getByText(seeds.productionTopicTitle, { exact: true }).waitFor({ state: 'visible' });
    }
    console.info('PASS: isolated real-API browser smoke (permissions, draft revoke, audit assignee, association search 11/101, short-drama project and cross-page workflow search)');
  } catch (error) {
    const detail = error instanceof Error ? error.stack || error.message : String(error);
    const outputs = [childOutput(api), childOutput(vite)].filter(Boolean).join('\n');
    if (outputs) console.error(`Local service output (last lines):\n${outputs.slice(-8_000)}`);
    console.error(detail);
    throw error;
  } finally {
    await memberContext?.close().catch(() => undefined);
    await adminContext?.close().catch(() => undefined);
    await scopeContext?.close().catch(() => undefined);
    await browser?.close().catch(() => undefined);
    await stopProcess(vite);
    await stopProcess(api);
    try { await dbClient?.close?.(); } catch { /* Removing the disposable directory remains the cleanup boundary. */ }
    await fs.promises.rm(tempRoot, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack || error.message : String(error));
  process.exitCode = 1;
});
