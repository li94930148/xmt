import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import type { Server } from 'node:http';
import { test } from 'vitest';
import { withSanitizedTestEnvironment } from '../helpers/sanitized-test-environment.js';

test('template management API permission and mutation contracts', async () => withSanitizedTestEnvironment(async () => {
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'xmt-template-integrity-'));
process.env.XMT_DB_PATH = path.join(directory, 'templates.db');
process.env.JWT_SECRET = 'template-integrity-secret';
let closeDatabase: (() => void | Promise<void>) | undefined;
let server: Server | undefined;
try {
const database = await import('../../api/database/db.js');
closeDatabase = database.closeDatabase;
const { execute, executeInsert } = await import('../../api/database/utils.js');
const { signToken } = await import('../../api/utils/jwt.js');
const { default: templatesRouter } = await import('../../api/routes/templates.js');

await database.initDatabase();
const memberId = await executeInsert("INSERT INTO users (username,password,email,role,name,enabled,force_change_password) VALUES ('template-member','unused','member@example.invalid','member','Member',1,0)");
const adminId = await executeInsert("INSERT INTO users (username,password,email,role,name,enabled,force_change_password) VALUES ('template-admin','unused','admin@example.invalid','admin','Admin',1,0)");
await execute('INSERT INTO user_roles (user_id,role_id) SELECT ?,id FROM roles WHERE code = ?', [memberId, 'member']);
await execute('INSERT INTO user_roles (user_id,role_id) SELECT ?,id FROM roles WHERE code = ?', [adminId, 'admin']);

const app = express();
app.use(express.json({ limit: '200kb' }));
app.use('/api/templates', templatesRouter);
const activeServer = app.listen(0, '127.0.0.1');
server = activeServer;
await new Promise<void>((resolve, reject) => {
  activeServer.once('listening', resolve);
  activeServer.once('error', reject);
});
const address = activeServer.address();
assert(address && typeof address !== 'string');
const base = `http://127.0.0.1:${address.port}/api/templates`;
const headers = (userId: number) => ({ authorization: `Bearer ${signToken({ userId })}`, 'content-type': 'application/json' });

  const denied = await fetch(base, { method: 'POST', headers: headers(memberId), body: JSON.stringify({ name: '无权限模板', template_data: '正文' }) });
  assert.equal(denied.status, 403);
  const invalid = await fetch(base, { method: 'POST', headers: headers(adminId), body: JSON.stringify({ name: '   ', template_data: '正文' }) });
  assert.equal(invalid.status, 400);
  const created = await fetch(base, { method: 'POST', headers: headers(adminId), body: JSON.stringify({ name: ' 短视频模板 ', platform: ' 抖音 ', description: ' 验收 ', template_data: { title: '标题' } }) });
  assert.equal(created.status, 200, JSON.stringify(await created.clone().json()));
  const createPayload = await created.json() as { success: boolean; data: { id: number } };
  assert.equal(createPayload.success, true);
  const templateId = createPayload.data.id;
  const list = await fetch(base, { headers: headers(memberId) });
  assert.equal(list.status, 200);
  const rows = (await list.json() as { data: Array<{ id: number; name: string; platform: string; template_data: string }> }).data;
  const saved = rows.find((row) => row.id === templateId);
  assert(saved);
  assert.equal(saved.name, '短视频模板');
  assert.equal(saved.platform, '抖音');
  assert.equal(saved.template_data, '{"title":"标题"}');
  const updated = await fetch(`${base}/${templateId}`, { method: 'PUT', headers: headers(adminId), body: JSON.stringify({ name: '更新模板', template_data: '新版正文' }) });
  assert.equal(updated.status, 200);
  const removed = await fetch(`${base}/${templateId}`, { method: 'DELETE', headers: headers(adminId) });
  assert.equal(removed.status, 200);
} finally {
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
}), 60_000);
