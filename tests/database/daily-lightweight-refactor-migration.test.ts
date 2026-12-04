import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createClient } from '@libsql/client';
import { test } from 'vitest';
import { dailyLightweightRefactorMigration } from '../../api/database/migrations/007_daily_lightweight_refactor.js';

test('daily lightweight refactor migration skips only existing columns and propagates schema failures', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'xmt-daily-lightweight-refactor-'));
  const client = createClient({ url: `file:${path.join(directory, 'legacy.db')}` });
  const brokenClient = createClient({ url: `file:${path.join(directory, 'missing-tables.db')}` });

  try {
    await client.execute(`CREATE TABLE monthly_summaries (
      id INTEGER PRIMARY KEY,
      work_summary_md TEXT NOT NULL DEFAULT ''
    )`);
    await client.execute(`CREATE TABLE yearly_summaries (
      id INTEGER PRIMARY KEY,
      achievements_md TEXT NOT NULL DEFAULT ''
    )`);
    await client.execute("INSERT INTO monthly_summaries(id,work_summary_md) VALUES(1,'保留的月度内容')");
    await client.execute("INSERT INTO yearly_summaries(id,achievements_md) VALUES(1,'保留的年度内容')");
    await client.execute('CREATE TABLE permissions (id INTEGER PRIMARY KEY, code TEXT UNIQUE, name TEXT, module TEXT)');
    await client.execute('CREATE TABLE roles (id INTEGER PRIMARY KEY, code TEXT UNIQUE)');
    await client.execute('CREATE TABLE role_permissions (role_id INTEGER, permission_id INTEGER, UNIQUE(role_id,permission_id))');
    await client.execute("INSERT INTO roles(code) VALUES('member'),('editor')");

    await dailyLightweightRefactorMigration.up(client);
    await dailyLightweightRefactorMigration.up(client);

    const monthlyColumns = await client.execute('PRAGMA table_info(monthly_summaries)');
    assert.deepEqual(
      monthlyColumns.rows.map((row) => String(row.name)),
      ['id', 'work_summary_md', 'key_projects_md', 'issues_plan_md'],
      'existing monthly columns are retained and only missing columns are added',
    );
    const yearlyColumns = await client.execute('PRAGMA table_info(yearly_summaries)');
    assert.deepEqual(
      yearlyColumns.rows.map((row) => String(row.name)),
      ['id', 'achievements_md', 'annual_summary_md', 'shortcomings_md', 'next_year_plan_md'],
      'existing yearly columns are retained and only missing columns are added',
    );
    assert.deepEqual((await client.execute('SELECT id,work_summary_md,key_projects_md,issues_plan_md FROM monthly_summaries')).rows[0], {
      id: 1,
      work_summary_md: '保留的月度内容',
      key_projects_md: '',
      issues_plan_md: '',
    }, 'existing monthly data is preserved and new fields receive their declared defaults');
    assert.deepEqual((await client.execute('SELECT id,annual_summary_md,achievements_md,shortcomings_md,next_year_plan_md FROM yearly_summaries')).rows[0], {
      id: 1,
      annual_summary_md: '',
      achievements_md: '保留的年度内容',
      shortcomings_md: '',
      next_year_plan_md: '',
    }, 'existing yearly data is preserved and new fields receive their declared defaults');

    await assert.rejects(
      dailyLightweightRefactorMigration.up(brokenClient),
      /no such table: monthly_summaries/i,
      'a real missing-table error must not be mistaken for an already-added column',
    );
    console.log('Daily lightweight refactor migration test passed.');
  } finally {
    client.close();
    brokenClient.close();
    fs.rmSync(directory, { recursive: true, force: true });
  }
}, 60_000);
