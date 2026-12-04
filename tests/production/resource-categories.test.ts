import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import type { Server } from 'node:http';
import { test } from 'vitest';
import { withSanitizedTestEnvironment } from '../helpers/sanitized-test-environment.js';

test('resource categories enforce hierarchy and permissions', async () => withSanitizedTestEnvironment(async () => {
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'xmt-resource-categories-'));
process.env.XMT_DB_PATH = path.join(directory, 'resource-categories.db');
process.env.JWT_SECRET = 'resource-categories-isolated-test-secret';
let closeDatabase: (() => void | Promise<void>) | undefined;
let server: Server | undefined;

try {
const database = await import('../../api/database/db.js');
closeDatabase = database.closeDatabase;
const { execute, executeInsert, queryOne } = await import('../../api/database/utils.js');
const { signToken } = await import('../../api/utils/jwt.js');
const { default: routes } = await import('../../api/routes/resource-center.js');

await database.initDatabase();
const adminId = await executeInsert(
  `INSERT INTO users(username,password,email,role,name,enabled,force_change_password) VALUES(?,?,?,?,?,1,0)`,
  ['category-test-admin', 'unused', 'category-admin@example.invalid', 'admin', '隔离分类管理员'],
);
const memberId = await executeInsert(
  `INSERT INTO users(username,password,email,role,name,enabled,force_change_password) VALUES(?,?,?,?,?,1,0)`,
  ['category-test-member', 'unused', 'category-member@example.invalid', 'member', '隔离普通成员'],
);
await execute('INSERT INTO user_roles (user_id,role_id) SELECT ?,id FROM roles WHERE code=?', [adminId, 'admin']);
await execute('INSERT INTO user_roles (user_id,role_id) SELECT ?,id FROM roles WHERE code=?', [memberId, 'member']);

const app = express();
app.use(express.json());
app.use('/api/resource-center', routes);
const activeServer = app.listen(0, '127.0.0.1');
server = activeServer;
await new Promise<void>((resolve, reject) => {
  activeServer.once('listening', resolve);
  activeServer.once('error', reject);
});
const address = activeServer.address();
assert(address && typeof address !== 'string');
const base = `http://127.0.0.1:${address.port}/api/resource-center`;
const adminHeaders = { Authorization: `Bearer ${signToken({ userId: adminId })}`, 'Content-Type': 'application/json' };
const memberHeaders = { Authorization: `Bearer ${signToken({ userId: memberId })}`, 'Content-Type': 'application/json' };

async function createCategory(name: string, parentId: number | null = null) {
  const response = await fetch(`${base}/categories`, {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({ library_type: 'knowledge', name, parent_id: parentId }),
  });
  assert.equal(response.status, 201, `category ${name} is created in the isolated database`);
  return Number((await response.json()).id);
}

  const rootId = await createCategory('原始根分类');
  const childId = await createCategory('子分类', rootId);
  const leafId = await createCategory('叶子分类', childId);
  const destinationId = await createCategory('目标分类');
  await execute('UPDATE resource_categories SET path=? WHERE id=?', ['/旧路径缓存', destinationId]);
  const destinationChildId = await createCategory('基于父级创建', destinationId);
  assert.equal((await queryOne<{ path: string }>('SELECT path FROM resource_categories WHERE id=?', [destinationChildId]))?.path, '/目标分类/基于父级创建', 'new child paths derive from parent relationships, not a stale denormalized path');

  const forbidden = await fetch(`${base}/categories/${rootId}`, {
    method: 'PUT', headers: memberHeaders,
    body: JSON.stringify({ name: '不应保存', parent_id: null }),
  });
  assert.equal(forbidden.status, 403, 'category writes remain behind resource:category_manage permission');

  const tagCreated = await fetch(`${base}/tags`, {
    method: 'POST', headers: adminHeaders, body: JSON.stringify({ name: '唯一标签' }),
  });
  assert.equal(tagCreated.status, 201);
  const tagCreatedPayload = await tagCreated.json() as { success?: boolean; data?: { id?: number } };
  assert.equal(tagCreatedPayload.success, true);
  assert.ok(tagCreatedPayload.data?.id);
  const duplicateTag = await fetch(`${base}/tags`, {
    method: 'POST', headers: adminHeaders, body: JSON.stringify({ name: '唯一标签' }),
  });
  assert.equal(duplicateTag.status, 409);
  const duplicateTagPayload = await duplicateTag.json() as { success?: boolean; code?: string; message?: string };
  assert.equal(duplicateTagPayload.success, false);
  assert.equal(duplicateTagPayload.code, 'RESOURCE_TAG_NAME_CONFLICT');
  assert.equal(duplicateTagPayload.message, '标签已存在');

  await execute(`
    CREATE TRIGGER reject_resource_tag_insert
    BEFORE INSERT ON resource_tags
    BEGIN SELECT RAISE(ABORT,'simulated tag storage failure'); END
  `);
  const tagStorageFailure = await fetch(`${base}/tags`, {
    method: 'POST', headers: adminHeaders, body: JSON.stringify({ name: '存储故障标签' }),
  });
  assert.equal(tagStorageFailure.status, 500);
  const tagStorageFailurePayload = await tagStorageFailure.json() as { success?: boolean; code?: string; message?: string };
  assert.equal(tagStorageFailurePayload.success, false);
  assert.equal(tagStorageFailurePayload.code, 'INTERNAL_ERROR');
  assert.equal(tagStorageFailurePayload.message, '标签创建失败，请稍后重试。');
  assert.equal(JSON.stringify(tagStorageFailurePayload).includes('simulated tag storage failure'), false);
  await execute('DROP TRIGGER reject_resource_tag_insert');

  const moved = await fetch(`${base}/categories/${rootId}`, {
    method: 'PUT', headers: adminHeaders,
    body: JSON.stringify({ name: '改名后的根分类', parent_id: destinationId }),
  });
  assert.equal(moved.status, 200);
  assert.equal((await queryOne<{ path: string }>('SELECT path FROM resource_categories WHERE id=?', [rootId]))?.path, '/目标分类/改名后的根分类');
  assert.equal((await queryOne<{ path: string }>('SELECT path FROM resource_categories WHERE id=?', [childId]))?.path, '/目标分类/改名后的根分类/子分类', 'moving or renaming a parent rebuilds descendant paths');
  assert.equal((await queryOne<{ path: string }>('SELECT path FROM resource_categories WHERE id=?', [leafId]))?.path, '/目标分类/改名后的根分类/子分类/叶子分类', 'nested descendant paths are rebuilt recursively');

  const cycle = await fetch(`${base}/categories/${rootId}`, {
    method: 'PUT', headers: adminHeaders,
    body: JSON.stringify({ name: '不应保存', parent_id: leafId }),
  });
  assert.equal(cycle.status, 409, 'relationship-based validation rejects moving a root under its descendant');
  assert.equal((await queryOne<{ name: string }>('SELECT name FROM resource_categories WHERE id=?', [rootId]))?.name, '改名后的根分类', 'rejected cycle leaves the current category unchanged');

  const blockedDelete = await fetch(`${base}/categories/${rootId}`, { method: 'DELETE', headers: adminHeaders });
  assert.equal(blockedDelete.status, 409, 'a category with descendants cannot be deleted');
  assert.equal((await queryOne<{ count: number }>('SELECT COUNT(*) AS count FROM resource_categories WHERE id=?', [rootId]))?.count, 1);

  for (const categoryId of [leafId, childId, rootId, destinationChildId, destinationId]) {
    const deleted = await fetch(`${base}/categories/${categoryId}`, { method: 'DELETE', headers: adminHeaders });
    assert.equal(deleted.status, 200, `empty category ${categoryId} can be deleted after its children`);
  }
  assert.equal((await queryOne<{ quick_check: string }>('PRAGMA quick_check'))?.quick_check, 'ok');
  assert.equal((await queryOne<{ count: number }>('SELECT COUNT(*) AS count FROM pragma_foreign_key_check'))?.count, 0);
  console.log('resource category hierarchy and permission tests passed');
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
