import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createClient } from '@libsql/client';
import { fileURLToPath } from 'node:url';

const testFile = fileURLToPath(import.meta.url);
const tsxCli = path.resolve(path.dirname(testFile), '../../node_modules/tsx/dist/cli.mjs');

async function hasBinding(db: typeof import('../../api/database/db.js').db, roleCode: string, permissionCode: string) {
  const result = await db.execute({
    sql: `SELECT 1 FROM role_permissions rp
          JOIN roles r ON r.id = rp.role_id
          JOIN permissions p ON p.id = rp.permission_id
          WHERE r.code = ? AND p.code = ? LIMIT 1`,
    args: [roleCode, permissionCode],
  });
  return result.rows.length > 0;
}

async function assertBinding(db: typeof import('../../api/database/db.js').db, roleCode: string, permissionCode: string, expected: boolean) {
  assert.equal(await hasBinding(db, roleCode, permissionCode), expected, `${roleCode} ${permissionCode}`);
}

async function initializeFreshDatabase() {
  const { initDatabase, db, closeDatabase } = await import('../../api/database/db.js');
  await initDatabase();
  await assertBinding(db, 'admin', 'douyin:view', true);
  await assertBinding(db, 'director', 'report:manage', true);
  await assertBinding(db, 'director', 'report:create', false);
  await assertBinding(db, 'member', 'report:view', true);
  await assertBinding(db, 'editor', 'topic:update', true);
  await assertBinding(db, 'editor', 'report:create', true);
  await assertBinding(db, 'editor', 'creator:data:view', true);
  closeDatabase();
}

async function prepareLegacyDatabase(dbPath: string) {
  const client = createClient({ url: `file:${dbPath}` });
  try {
    await client.execute(`CREATE TABLE roles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      description TEXT,
      is_system BOOLEAN DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);
    await client.execute(`CREATE TABLE permissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      module TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);
    await client.execute(`CREATE TABLE role_permissions (
      role_id INTEGER NOT NULL,
      permission_id INTEGER NOT NULL,
      PRIMARY KEY (role_id, permission_id)
    )`);

    const roles = ['admin', 'director', 'member', 'editor', 'copywriter', 'post_production', 'camera'];
    for (const code of roles) {
      const isEditor = code === 'editor';
      await client.execute({
        sql: `INSERT INTO roles (code, name, description, is_system) VALUES (?, ?, ?, ?)`,
        args: [code, isEditor ? '团队自定义编辑' : code, isEditor ? '管理员维护的角色说明' : null, isEditor ? 0 : 1],
      });
    }

    const permissions: Array<[string, string]> = [
      ['topic:create', 'topic'], ['topic:view', 'topic'], ['topic:update', 'topic'],
      ['production:view', 'production'], ['production:update', 'production'],
      ['workflow:shooting', 'workflow'], ['workflow:publishing', 'workflow'], ['workflow:comment', 'workflow'],
      ['report:view', 'report'], ['report:create', 'report'], ['report:manage', 'report'],
      ['creator:data:view', 'creator'], ['creator:data:manage', 'creator'],
      ['creator:report:view', 'creator'], ['creator:report:manage', 'creator'],
      ['douyin:view', 'douyin'], ['douyin:account', 'douyin'], ['douyin:sync', 'douyin'], ['douyin:report', 'douyin'],
    ];
    for (const [code, module] of permissions) {
      await client.execute({ sql: `INSERT INTO permissions (code, name, module) VALUES (?, ?, ?)`, args: [code, code, module] });
    }

    // Legacy configuration: editor has retained a content grant and member has
    // a custom grant; other defaults were explicitly revoked before the upgrade.
    const bindings: Array<[string, string]> = [
      ['editor', 'topic:create'], ['member', 'douyin:view'],
      ['director', 'report:view'], ['director', 'report:manage'],
    ];
    for (const [roleCode, permissionCode] of bindings) {
      await client.execute({
        sql: `INSERT INTO role_permissions (role_id, permission_id)
              SELECT r.id, p.id FROM roles r, permissions p WHERE r.code = ? AND p.code = ?`,
        args: [roleCode, permissionCode],
      });
    }
  } finally {
    client.close();
  }
}

async function initializeLegacyDatabase(dbPath: string) {
  await prepareLegacyDatabase(dbPath);
  const { initDatabase, db, closeDatabase } = await import('../../api/database/db.js');

  // First initialization models the actual upgrade. Existing grants and
  // revocations must survive both that migration and a second restart.
  for (let cycle = 0; cycle < 2; cycle += 1) {
    await initDatabase();
    await assertBinding(db, 'editor', 'topic:update', false);
    await assertBinding(db, 'editor', 'report:create', false);
    await assertBinding(db, 'editor', 'creator:data:view', false);
    await assertBinding(db, 'admin', 'douyin:view', false);
    await assertBinding(db, 'member', 'douyin:view', true);
    await assertBinding(db, 'editor', 'topic:create', true);
    await assertBinding(db, 'director', 'report:create', false);
    const editor = await db.execute({
      sql: `SELECT name, description, is_system FROM roles WHERE code = 'editor'`,
    });
    assert.equal(editor.rows[0]?.name, '团队自定义编辑', `existing role name survives initialization ${cycle + 1}`);
    assert.equal(editor.rows[0]?.description, '管理员维护的角色说明', `existing role description survives initialization ${cycle + 1}`);
    assert.equal(Number(editor.rows[0]?.is_system), 0, `existing role metadata survives initialization ${cycle + 1}`);
  }

  const migration = await db.execute({
    sql: `SELECT value FROM app_meta WHERE key = ?`,
    args: ['role_permission_seed_policy_20261209'],
  });
  assert.equal(migration.rows[0]?.value, 'existing_role_bindings_preserved');
  closeDatabase();
}

const mode = process.argv.find((argument) => ['--child-fresh', '--child-legacy'].includes(argument));
if (mode === '--child-fresh') {
  await initializeFreshDatabase();
  console.log('Fresh database role defaults passed');
} else if (mode === '--child-legacy') {
  await initializeLegacyDatabase(process.env.XMT_DB_PATH!);
  console.log('Legacy role permission persistence passed');
} else {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'xmt-role-permission-seed-'));
  try {
    for (const mode of ['fresh', 'legacy'] as const) {
      const env = {
        ...process.env,
        NODE_ENV: 'test',
        LOG_LEVEL: 'silent',
        XMT_DB_PATH: path.join(directory, `${mode}.db`),
      };
      const child = spawnSync(process.execPath, [tsxCli, testFile, `--child-${mode}`], {
        env,
        encoding: 'utf8',
        timeout: 120_000,
      });
      assert.equal(child.status, 0, `${mode} role-permission child failed: ${child.stderr || child.stdout}`);
      assert.match(child.stdout, mode === 'fresh' ? /Fresh database role defaults passed/ : /Legacy role permission persistence passed/);
    }
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
  console.log('Role permission seed persistence test passed');
}
