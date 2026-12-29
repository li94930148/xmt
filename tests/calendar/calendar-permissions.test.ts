import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import type { Server } from 'node:http';
import { test } from 'vitest';
import { withSanitizedTestEnvironment } from '../helpers/sanitized-test-environment.js';

test('calendar permissions and creation recovery remain actor-scoped', async () => withSanitizedTestEnvironment(async () => {
  let directory = '';
  let closeDatabase: (() => void | Promise<void>) | undefined;
  let server: Server | undefined;
  const originalFetch = globalThis.fetch;

  try {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'xmt-calendar-access-'));
    process.env.XMT_DB_PATH = path.join(directory, 'calendar.db');
    process.env.JWT_SECRET = 'calendar-access-test-secret';

    const databaseModule = await import('../../api/database/db.js');
    closeDatabase = databaseModule.closeDatabase;
    const [{ execute, executeInsert, queryOne }, { signToken }, { default: calendarRoutes }] = await Promise.all([
      import('../../api/database/utils.js'),
      import('../../api/utils/jwt.js'),
      import('../../api/routes/calendar.js'),
    ]);
    await databaseModule.initDatabase();

async function createUser(username: string, role: string) {
  return executeInsert(
    `INSERT INTO users(username,password,email,role,name,enabled,force_change_password) VALUES(?,?,?,?,?,1,0)`,
    [username, 'unused', `${username}@example.invalid`, role, username],
  );
}

const ownerId = await createUser('calendar-owner', 'calendar_member');
const outsiderId = await createUser('calendar-outsider', 'calendar_member');
const adminId = await createUser('calendar-admin', 'admin');
const ownerTopicId = await executeInsert(
  `INSERT INTO topics(title,description,platform,deadline,creator_id,assignee_id,status) VALUES('我的排期选题','test','douyin','2026-10-04',?,?,'production')`,
  [ownerId, ownerId],
);
const otherTopicId = await executeInsert(
  `INSERT INTO topics(title,description,platform,deadline,creator_id,assignee_id,status) VALUES('他人的排期选题','test','douyin','2026-10-05',?,?,'production')`,
  [outsiderId, outsiderId],
);

    const app = express();
    app.use(express.json());
    app.use('/api/calendar', calendarRoutes);
    server = app.listen(0, '127.0.0.1');
    const activeServer = server;
    await new Promise<void>((resolve, reject) => {
      activeServer.once('listening', resolve);
      activeServer.once('error', reject);
    });
const address = activeServer.address();
assert(address && typeof address !== 'string');
const base = `http://127.0.0.1:${address.port}/api/calendar`;
const headers = (userId: number) => ({ authorization: `Bearer ${signToken({ userId })}`, 'content-type': 'application/json' });
async function readSuccess<T>(response: Response): Promise<T> {
  const body = await response.json() as { success?: boolean; data?: T };
  assert.equal(body.success, true, 'calendar success responses use the standard envelope');
  return body.data as T;
}

try {
  const unauthenticated = await fetch(base);
  assert.equal(unauthenticated.status, 401, 'calendar routes require authentication');

  const ownerCreate = await fetch(base, {
    method: 'POST', headers: headers(ownerId),
    body: JSON.stringify({ title: '我的日历事件', event_date: '2026-10-01', topic_id: ownerTopicId }),
  });
  assert.equal(ownerCreate.status, 200);
  const ownerEventId = (await readSuccess<{ id: number }>(ownerCreate)).id;

  const unlinkedCreate = await fetch(base, {
    method: 'POST', headers: headers(ownerId),
    body: JSON.stringify({ title: '个人未关联事件', event_date: '2026-10-02' }),
  });
  assert.equal(unlinkedCreate.status, 200, 'authenticated members may create unlinked personal calendar events');
  const unlinkedId = (await readSuccess<{ id: number }>(unlinkedCreate)).id;

  const crossTopicCreate = await fetch(base, {
    method: 'POST', headers: headers(ownerId),
    body: JSON.stringify({ title: '越权关联', event_date: '2026-10-03', topic_id: otherTopicId }),
  });
  assert.equal(crossTopicCreate.status, 403, 'users without topic access cannot create linked events');
  assert.equal((await crossTopicCreate.json() as { success?: boolean; code?: string }).code, 'PERMISSION_DENIED');

  const ownerList = await fetch(`${base}?year=2026&month=10`, { headers: headers(ownerId) });
  assert.equal(ownerList.status, 200);
  const ownerRows = await readSuccess<Array<{ id: number; source_type?: string; topic_id?: number }>>(ownerList);
  assert(ownerRows.some((row) => row.id === ownerEventId && row.source_type === 'event'));
  assert(ownerRows.some((row) => row.id === ownerTopicId && row.source_type === 'topic'), 'users can see deadlines for topics they own or are assigned');
  assert(!ownerRows.some((row) => row.id === otherTopicId && row.source_type === 'topic'), 'unrelated topic deadlines stay hidden');

  const cameraId = await createUser('calendar-camera', 'camera');
  const cameraRows = await readSuccess<Array<{ id: number; source_type: string }>>(await fetch(`${base}?year=2026&month=10`, { headers: headers(cameraId) }));
  assert(cameraRows.some((row) => row.id === ownerTopicId && row.source_type === 'topic'), 'global content viewers retain the existing topic visibility scope');
  assert(cameraRows.some((row) => row.id === otherTopicId && row.source_type === 'topic'));
  assert(!cameraRows.some((row) => row.source_type === 'event'), 'global topic visibility does not grant access to other people\'s personal calendar events');

  const monthBoundaryEvents = [];
  for (const event_date of ['2026-11-30T16:30:00Z', '2026-12-31T16:30:00Z', '2026-12-31 23:30:00', '2026-12-31T23:30:00+08:00']) {
    const response = await fetch(base, { method: 'POST', headers: headers(ownerId), body: JSON.stringify({ title: '北京时间边界', event_date }) });
    assert.equal(response.status, 200);
    monthBoundaryEvents.push((await readSuccess<{ id: number }>(response)).id);
  }
  const boundaryTopicId = await executeInsert(
    `INSERT INTO topics(title,platform,deadline,creator_id,status) VALUES('北京时间截止','douyin','2026-11-30T16:30:00Z',?,'production')`, [ownerId],
  );
  const decemberRows = await readSuccess<Array<{ id: number; source_type: string }>>(await fetch(`${base}?year=2026&month=12`, { headers: headers(ownerId) }));
  assert(decemberRows.some((row) => row.source_type === 'event' && row.id === monthBoundaryEvents[0]), 'UTC November endpoint belongs to Beijing December');
  assert(!decemberRows.some((row) => row.source_type === 'event' && row.id === monthBoundaryEvents[1]), 'UTC December endpoint belongs to Beijing January');
  assert(decemberRows.some((row) => row.source_type === 'event' && row.id === monthBoundaryEvents[2]), 'naive historical timestamps already represent Beijing time');
  assert(decemberRows.some((row) => row.source_type === 'event' && row.id === monthBoundaryEvents[3]), 'explicit Beijing offset retains the December day');
  assert(decemberRows.some((row) => row.source_type === 'topic' && row.id === boundaryTopicId), 'topic deadlines follow the same Beijing month contract');

  const ownUpdate = await fetch(`${base}/${ownerEventId}`, {
    method: 'PUT', headers: headers(ownerId), body: JSON.stringify({ title: '本人更新' }),
  });
  assert.equal(ownUpdate.status, 200);
  assert.equal((await readSuccess<{ message: string }>(ownUpdate)).message, '日历事件更新成功');
  const deniedUpdate = await fetch(`${base}/${ownerEventId}`, {
    method: 'PUT', headers: headers(outsiderId), body: JSON.stringify({ title: '越权更新' }),
  });
  assert.equal(deniedUpdate.status, 403);
  assert.equal((await deniedUpdate.json() as { success?: boolean }).success, false);

  const deniedDelete = await fetch(`${base}/${unlinkedId}`, { method: 'DELETE', headers: headers(outsiderId) });
  assert.equal(deniedDelete.status, 403);
  assert.equal((await deniedDelete.json() as { code?: string }).code, 'PERMISSION_DENIED');
  const ownerDelete = await fetch(`${base}/${unlinkedId}`, { method: 'DELETE', headers: headers(ownerId) });
  assert.equal(ownerDelete.status, 200);
  assert.equal((await readSuccess<{ message: string }>(ownerDelete)).message, '日历事件删除成功');
  const retained = await queryOne<{ id: number }>(`SELECT id FROM calendar_events WHERE id = ?`, [ownerEventId]);
  assert(retained, 'owner cannot accidentally delete a separate linked event while removing their unlinked event');

  const adminDelete = await fetch(`${base}/${ownerEventId}`, { method: 'DELETE', headers: headers(adminId) });
  assert.equal(adminDelete.status, 200, 'privileged admins can manage calendar events');
  assert.equal((await readSuccess<{ message: string }>(adminDelete)).message, '日历事件删除成功');

  const createRequestId = 'a01b2c3d-4e5f-4678-8a9b-0c1d2e3f4a50';
  const createPayload = { title: '可安全重放的日历事件', description: '同一请求不应创建第二条', event_date: '2026-10-06', event_type: 'meeting' };
  const idempotentCreate = () => fetch(base, {
    method: 'POST', headers: headers(ownerId),
    body: JSON.stringify({ ...createPayload, client_request_id: createRequestId }),
  });
  const firstCreate = await idempotentCreate();
  assert.equal(firstCreate.status, 200);
  const firstResult = await readSuccess<{ id: number; idempotent_replay?: boolean }>(firstCreate);
  assert.equal(firstResult.idempotent_replay, false);
  const replayCreate = await idempotentCreate();
  assert.equal(replayCreate.status, 200, 'same account and payload safely replay the same create request');
  const replayResult = await readSuccess<{ id: number; idempotent_replay?: boolean }>(replayCreate);
  assert.equal(replayResult.id, firstResult.id);
  assert.equal(replayResult.idempotent_replay, true);

  const conflictingReplay = await fetch(base, {
    method: 'POST', headers: headers(ownerId),
    body: JSON.stringify({ ...createPayload, title: '不同内容不能复用请求编号', client_request_id: createRequestId }),
  });
  assert.equal(conflictingReplay.status, 409, 'reusing a request ID for a different payload is rejected');
  const conflictBody = await conflictingReplay.json() as { success?: boolean; code?: string };
  assert.equal(conflictBody.success, false);
  assert.equal(conflictBody.code, 'CALENDAR_CREATE_REQUEST_CONFLICT');
  const ownerStatus = await fetch(`${base}/create-request/${createRequestId}`, { headers: headers(ownerId) });
  assert.equal(ownerStatus.status, 200);
  assert.equal(ownerStatus.headers.get('Cache-Control'), 'no-store', 'confirmed creation status must not be cached');
  assert.equal((await readSuccess<{ eventId: number }>(ownerStatus)).eventId, firstResult.id);
  const outsiderStatus = await fetch(`${base}/create-request/${createRequestId}`, { headers: headers(outsiderId) });
  assert.equal(outsiderStatus.status, 404, 'create status cannot reveal another account\'s event');
  assert.equal(outsiderStatus.headers.get('Cache-Control'), 'no-store', 'owner-scoped missing status must not be cached');
  const invalidStatus = await fetch(`${base}/create-request/not-a-uuid`, { headers: headers(ownerId) });
  assert.equal(invalidStatus.status, 400);
  assert.equal(invalidStatus.headers.get('Cache-Control'), 'no-store', 'invalid status responses must not be cached');
  const unauthenticatedStatus = await fetch(`${base}/create-request/${createRequestId}`);
  assert.equal(unauthenticatedStatus.status, 401);
  assert.equal(unauthenticatedStatus.headers.get('Cache-Control'), 'no-store', 'authentication failures must not be cached');
  const createdCount = await queryOne<{ total: number }>(
    `SELECT COUNT(*) AS total FROM calendar_events WHERE title=? AND creator_id=?`,
    [createPayload.title, ownerId],
  );
  assert.equal(Number(createdCount?.total), 1, 'replay leaves exactly one calendar event');

  const deleteIdempotentEvent = await fetch(`${base}/${firstResult.id}`, { method: 'DELETE', headers: headers(adminId) });
  assert.equal(deleteIdempotentEvent.status, 200);
  const deletedStatus = await fetch(`${base}/create-request/${createRequestId}`, { headers: headers(ownerId) });
  assert.equal(deletedStatus.status, 410, 'deleted request remains a tombstone');
  assert.equal(deletedStatus.headers.get('Cache-Control'), 'no-store', 'deleted status tombstones must not be cached');
  const deletedStatusBody = await deletedStatus.json() as { success?: boolean; code?: string; data?: { deleted?: boolean } };
  assert.equal(deletedStatusBody.success, false);
  assert.equal(deletedStatusBody.code, 'CALENDAR_CREATE_REQUEST_DELETED');
  assert.equal(deletedStatusBody.data?.deleted, true);
  const deletedReplay = await idempotentCreate();
  assert.equal(deletedReplay.status, 410, 'a late replay cannot recreate a deleted calendar event');
  assert.equal((await deletedReplay.json() as { data?: { deleted?: boolean } }).data?.deleted, true);
  const noResurrection = await queryOne<{ total: number }>(
    `SELECT COUNT(*) AS total FROM calendar_events WHERE title=? AND creator_id=?`,
    [createPayload.title, ownerId],
  );
  assert.equal(Number(noResurrection?.total), 0);

  await execute('DELETE FROM calendar_event_create_request_keys');
  await execute('DELETE FROM calendar_events');
  await execute('DROP TABLE calendar_events');
  const failedList = await fetch(`${base}?year=2026&month=10`, { headers: headers(ownerId) });
  assert.equal(failedList.status, 500);
  const safeError = await failedList.json() as { success?: boolean; code?: string; message?: string; error?: unknown };
  assert.equal(safeError.success, false);
  assert.equal(safeError.code, 'INTERNAL_ERROR');
  assert.equal(safeError.message, '获取日历事件失败');
  assert.equal(safeError.error, undefined, 'database details are not returned to clients');
} finally {
  if (server?.listening) {
    await new Promise<void>((resolve, reject) => server?.close((error) => error ? reject(error) : resolve()));
    server = undefined;
  }
}

const originalFetch = globalThis.fetch;
try {
  const { createCalendarEvent, getCalendarEvents, getCalendarEventCreateStatus } = await import('../../src/api/calendar.js');
  let statusRequestInit: RequestInit | undefined;
  globalThis.fetch = (async (_input, init) => {
    statusRequestInit = init;
    return { ok: true, status: 200, json: async () => ({ success: true, data: { eventId: 32 } }) } as Response;
  }) as typeof fetch;
  assert.deepEqual(await getCalendarEventCreateStatus('a01b2c3d-4e5f-4678-8a9b-0c1d2e3f4a50'), { status: 'created', eventId: 32 });
  assert.equal(statusRequestInit?.cache, 'no-store', 'client recovery reads must bypass the browser cache');

  globalThis.fetch = (async () => ({ ok: true, status: 200, json: async () => ({ eventId: 33 }) }) as Response) as typeof fetch;
  assert.deepEqual(await getCalendarEventCreateStatus('a01b2c3d-4e5f-4678-8a9b-0c1d2e3f4a50'), { status: 'created', eventId: 33 });

  const events = [{ id: 4, title: '合同日历项' }];
  globalThis.fetch = (async () => ({ ok: true, status: 200, json: async () => ({ success: true, data: events }) }) as Response) as typeof fetch;
  assert.deepEqual(await getCalendarEvents({ year: 2026, month: 10 }), { data: events });
  globalThis.fetch = (async () => ({ ok: true, status: 200, json: async () => ({ data: events }) }) as Response) as typeof fetch;
  assert.deepEqual(await getCalendarEvents({ year: 2026, month: 10 }), { data: events }, 'legacy list payloads remain supported');

  globalThis.fetch = (async () => ({
    ok: true,
    status: 200,
    json: async () => ({ success: true, message: '日历事件创建成功', data: { id: 34, idempotent_replay: false } }),
  } as Response)) as typeof fetch;
  assert.deepEqual(
    await createCalendarEvent({ title: '标准格式', event_date: '2026-10-08' }),
    { id: 34, idempotent_replay: false, message: '日历事件创建成功' },
  );
  globalThis.fetch = (async () => ({
    ok: true,
    status: 200,
    json: async () => ({ message: '日历事件创建成功', id: 35 }),
  } as Response)) as typeof fetch;
  assert.deepEqual(
    await createCalendarEvent({ title: '旧格式', event_date: '2026-10-09' }),
    { message: '日历事件创建成功', id: 35 },
  );
  globalThis.fetch = (async () => ({
    ok: false,
    status: 409,
    json: async () => ({ success: false, error: '请求编号冲突', code: 'CALENDAR_CREATE_REQUEST_CONFLICT' }),
  } as Response)) as typeof fetch;
  await assert.rejects(
    createCalendarEvent({ title: '冲突', event_date: '2026-10-10' }),
    (error: unknown) => error instanceof Error
      && error.message === '请求编号冲突'
      && (error as Error & { status?: number }).status === 409,
  );

  globalThis.fetch = (async () => ({ ok: true, json: async () => ({ data: 'not-an-array' }) }) as Response) as typeof fetch;
  await assert.rejects(getCalendarEvents({ year: 2026, month: 10 }), /日历数据格式不正确/);
} finally {
  globalThis.fetch = originalFetch;
}

  } finally {
    globalThis.fetch = originalFetch;
    if (server?.listening) await new Promise<void>((resolve, reject) => server?.close(error => error ? reject(error) : resolve()));
    await closeDatabase?.();
    if (directory) fs.rmSync(directory, { recursive: true, force: true });
  }
}));
